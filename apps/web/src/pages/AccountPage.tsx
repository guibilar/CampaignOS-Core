import type { FormEvent } from "react";
import { useEffect, useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import { useMutation, useQuery } from "urql";
import {
  Button,
  FilePickerButton,
  Form,
  FormError,
  FormField,
  ImageCropper,
  Input,
  SettingsSection,
  UserAvatar,
} from "@campaignos/ui";
import type { CropAspect } from "@campaignos/ui";

import {
  ChangePasswordDocument,
  DeleteMyAccountDocument,
  MeDocument,
  RemoveAvatarDocument,
  RequestEmailChangeDocument,
  UpdateProfileDocument,
  UploadAvatarDocument,
} from "../gql/graphql";
import { useImageCropUpload } from "../hooks/useImageCropUpload";
import { resolveAvatarUrl } from "../lib/apiOrigin";
import { formatGraphQLError } from "../lib/graphqlError";
import { MIN_PASSWORD_LENGTH, PASSWORD_HINT } from "../lib/passwordRules";
import { ACCEPTED_IMAGE_TYPES } from "../lib/imageUploads";
import { logoutAndReset } from "../lib/logout";
import { ApiTokensSection } from "../components/ApiTokensSection";
import styles from "./AccountPage.module.css";

// An avatar is always drawn in a square box (UserAvatar sets width === height),
// so the only other shape worth offering is an unconstrained one.
const AVATAR_ASPECT_OPTIONS: CropAspect[] = [1, "free"];

export function AccountPage() {
  const navigate = useNavigate();
  const [{ data: meData }, refetchMe] = useQuery({ query: MeDocument });
  const [{ fetching }, changePassword] = useMutation(ChangePasswordDocument);
  const [{ fetching: savingProfile }, updateProfile] = useMutation(
    UpdateProfileDocument,
  );
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);
  const [profileError, setProfileError] = useState<string | null>(null);
  const [profileSaved, setProfileSaved] = useState(false);
  const [{ fetching: deleting }, deleteMyAccount] = useMutation(
    DeleteMyAccountDocument,
  );
  const [confirmingDelete, setConfirmingDelete] = useState(false);
  const [deleteError, setDeleteError] = useState<string | null>(null);
  const [{ fetching: uploadingAvatar }, uploadAvatar] =
    useMutation(UploadAvatarDocument);
  const [{ fetching: removingAvatar }, removeAvatar] =
    useMutation(RemoveAvatarDocument);
  const [avatarError, setAvatarError] = useState<string | null>(null);
  // Also where this page's client-side size check now lives — it had none
  // before, and leaned entirely on the server to reject an oversize file.
  const avatarUpload = useImageCropUpload({
    aspect: 1,
    aspectOptions: AVATAR_ASPECT_OPTIONS,
    onUpload: handleAvatarUpload,
  });
  const [{ fetching: requestingEmail }, requestEmailChange] = useMutation(
    RequestEmailChangeDocument,
  );
  const [emailError, setEmailError] = useState<string | null>(null);
  const [emailRequested, setEmailRequested] = useState<string | null>(null);
  const [numberCopied, setNumberCopied] = useState(false);
  const copiedTimerRef = useRef<ReturnType<typeof setTimeout> | undefined>(
    undefined,
  );

  useEffect(() => () => clearTimeout(copiedTimerRef.current), []);

  async function handleCopyNumber() {
    const campaignOsNumber = meData?.me?.campaignOsNumber;

    if (!campaignOsNumber) {
      return;
    }

    try {
      await navigator.clipboard.writeText(campaignOsNumber);
      setNumberCopied(true);
      // Back to "Copy" after a moment, so a second copy gives feedback again.
      clearTimeout(copiedTimerRef.current);
      copiedTimerRef.current = setTimeout(() => setNumberCopied(false), 2000);
    } catch {
      // Clipboard access can be refused (denied permission, or a non-secure
      // origin). Nothing to recover from and nothing to warn about: the
      // number is printed right beside the button, so it can still be read
      // off the screen or selected by hand.
    }
  }

  async function handleRequestEmailChange(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setEmailError(null);
    setEmailRequested(null);

    const form = event.currentTarget;
    const data = new FormData(form);
    const newEmail = String(data.get("newEmail"));

    const result = await requestEmailChange({
      newEmail,
      currentPassword: String(data.get("emailPassword")),
    });

    if (result.error) {
      setEmailError(
        formatGraphQLError(result.error) ?? "Couldn't start the email change.",
      );
      return;
    }

    // Nothing has changed yet — the address only moves once the link in
    // that inbox is followed.
    form.reset();
    setEmailRequested(newEmail);
  }

  async function handleAvatarUpload(file: File) {
    setAvatarError(null);
    const result = await uploadAvatar({ file });

    if (result.error) {
      setAvatarError(
        formatGraphQLError(result.error) ?? "Couldn't upload that image.",
      );
      return;
    }
    refetchMe({ requestPolicy: "network-only" });
  }

  async function handleAvatarRemove() {
    if (removingAvatar) {
      return;
    }
    setAvatarError(null);
    const result = await removeAvatar({});

    if (result.error) {
      setAvatarError(
        formatGraphQLError(result.error) ?? "Couldn't remove your avatar.",
      );
      return;
    }
    refetchMe({ requestPolicy: "network-only" });
  }

  async function handleDeleteAccount(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setDeleteError(null);

    const data = new FormData(event.currentTarget);
    const result = await deleteMyAccount({
      currentPassword: String(data.get("deletePassword")),
    });

    // Check the deletion result BEFORE any reset. The runner handed to
    // logoutAndReset below is a no-op that always succeeds, so logoutAndReset
    // itself cannot tell a failed deletion apart — it would reset and redirect
    // while the account (and its session) still exists. On failure, stay on
    // the page and surface the error, matching the other handlers here.
    if (result.error) {
      setDeleteError(
        formatGraphQLError(result.error) ?? "Couldn't delete your account.",
      );
      return;
    }

    // Deletion succeeded and the server already cleared the session cookie.
    // Route the exit through the same reset logout uses: clear the app's
    // localStorage and hard-navigate so the urql singleton is recreated with
    // an empty cache. A bare in-SPA navigate would leave the just-deleted
    // user's cached campaigns/entities in memory for the next person on a
    // shared browser. The mutation has already run, so the runner is a no-op
    // that only carries logoutAndReset's cache/storage reset.
    await logoutAndReset(() => Promise.resolve(), "/login");
  }

  async function handleUpdateProfile(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setProfileError(null);
    setProfileSaved(false);

    const data = new FormData(event.currentTarget);
    const result = await updateProfile({
      input: { displayName: String(data.get("displayName")) },
    });

    if (result.error) {
      setProfileError(
        formatGraphQLError(result.error) ?? "Couldn't save your profile.",
      );
      return;
    }

    // Every other surface reads the name off the Me query, so refresh it
    // rather than letting the header and the form disagree.
    refetchMe({ requestPolicy: "network-only" });
    setProfileSaved(true);
  }

  async function handleChangePassword(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError(null);
    setSaved(false);

    const form = event.currentTarget;
    const data = new FormData(form);
    const newPassword = String(data.get("newPassword"));

    if (newPassword !== String(data.get("confirmPassword"))) {
      setError("The two new passwords don't match.");
      return;
    }

    const result = await changePassword({
      input: {
        currentPassword: String(data.get("currentPassword")),
        newPassword,
      },
    });

    if (result.error) {
      setError(formatGraphQLError(result.error) ?? "Couldn't change password.");
      return;
    }

    // The server re-issued the auth cookie as part of this response, so this
    // session survives; every other device was signed out.
    form.reset();
    setSaved(true);
  }

  return (
    <main>
      <header className={styles.header}>
        <div>
          <h1>Account</h1>
          <p className={styles.lede}>Manage your sign-in details.</p>
        </div>
        <Button variant="secondary" onClick={() => navigate("/dashboard")}>
          Back to campaigns
        </Button>
      </header>

      <div className={styles.grid}>
        <SettingsSection
          title="Profile"
          description="Your display name is what other members of your campaigns see."
        >
          <p className={styles.identity}>
            Signed in as{" "}
            <span className={styles.identityEmail}>
              {meData?.me?.email ?? "—"}
            </span>
          </p>

          {/* The one identifier here that's safe to hand out: unlike the
              email above it, a CampaignOS number is exposed to every other
              account by design, and it's the only thing an Owner can invite
              you with (see InviteMemberDialog). Nothing else in the app
              shows you your own, so without this you'd have no way to answer
              "what's your number?". */}
          <div className={styles.numberRow}>
            <div>
              <p className={styles.numberLabel}>CampaignOS number</p>
              <code className={styles.numberValue}>
                {meData?.me?.campaignOsNumber ?? "—"}
              </code>
            </div>
            <Button
              type="button"
              variant="secondary"
              onClick={handleCopyNumber}
              disabled={!meData?.me?.campaignOsNumber}
              // Spelled out because "Copy" alone says nothing about what
              // gets copied, and the name changes with the state so a
              // screen reader announces the copy landing, which a visual-
              // only label swap wouldn't.
              aria-label={
                numberCopied
                  ? "Copied CampaignOS number"
                  : "Copy CampaignOS number"
              }
            >
              {numberCopied ? "Copied" : "Copy"}
            </Button>
          </div>
          <p className={styles.numberHint}>
            Share this instead of your email — it&rsquo;s how a Storyteller
            invites you to a campaign.
          </p>

          <div className={styles.avatarRow}>
            <UserAvatar
              displayName={meData?.me?.displayName ?? "?"}
              avatarUrl={resolveAvatarUrl(meData?.me?.avatarUrl)}
              size={64}
            />
            <div>
              <div className={styles.avatarActions}>
                <FilePickerButton
                  accept={ACCEPTED_IMAGE_TYPES}
                  onFileSelected={avatarUpload.pickFile}
                  disabled={uploadingAvatar}
                >
                  {uploadingAvatar ? "Uploading…" : "Change picture"}
                </FilePickerButton>
                {avatarUpload.cropperProps ? (
                  <ImageCropper
                    {...avatarUpload.cropperProps}
                    busy={uploadingAvatar}
                  />
                ) : null}
                {meData?.me?.avatarUrl ? (
                  <Button
                    type="button"
                    variant="secondary"
                    onClick={handleAvatarRemove}
                    disabled={removingAvatar}
                  >
                    {removingAvatar ? "Removing…" : "Remove"}
                  </Button>
                ) : null}
              </div>
              <p className={styles.avatarHint}>PNG, JPG, GIF or WebP.</p>
            </div>
          </div>
          <FormError className={styles.error}>
            {avatarUpload.error ?? avatarError}
          </FormError>

          <Form onSubmit={handleUpdateProfile}>
            <FormField label="Display name" htmlFor="displayName">
              <Input
                id="displayName"
                name="displayName"
                // Remounts when the loaded name arrives so defaultValue takes
                // effect, without turning this into a controlled input.
                key={meData?.me?.displayName ?? ""}
                defaultValue={meData?.me?.displayName ?? ""}
                maxLength={60}
                required
              />
            </FormField>
            <div className={styles.formActions}>
              <Button type="submit" disabled={savingProfile}>
                {savingProfile ? "Saving…" : "Save profile"}
              </Button>
              {profileSaved ? (
                <p className={styles.success}>Profile saved.</p>
              ) : null}
            </div>
          </Form>

          <FormError className={styles.error}>{profileError}</FormError>
        </SettingsSection>

        <SettingsSection
          title="Change email"
          description={
            <>
              We&rsquo;ll send a confirmation link to the new address. Your
              email only changes once you follow it, and doing so signs you out
              everywhere.
            </>
          }
        >
          <Form onSubmit={handleRequestEmailChange}>
            <FormField label="New email" htmlFor="newEmail">
              <Input id="newEmail" name="newEmail" type="email" required />
            </FormField>
            <FormField label="Confirm your password" htmlFor="emailPassword">
              <Input
                id="emailPassword"
                name="emailPassword"
                type="password"
                autoComplete="current-password"
                required
              />
            </FormField>
            <div className={styles.formActions}>
              <Button type="submit" disabled={requestingEmail}>
                {requestingEmail ? "Sending…" : "Send confirmation link"}
              </Button>
            </div>
          </Form>

          <FormError className={styles.error}>{emailError}</FormError>
          {emailRequested ? (
            <p className={styles.success}>
              Check {emailRequested} for a confirmation link. Your email
              hasn&rsquo;t changed yet.
            </p>
          ) : null}
        </SettingsSection>

        <SettingsSection
          title="Change password"
          description="Changing your password signs you out on every other device."
        >
          <Form onSubmit={handleChangePassword}>
            <FormField label="Current password" htmlFor="currentPassword">
              <Input
                id="currentPassword"
                name="currentPassword"
                type="password"
                autoComplete="current-password"
                required
              />
            </FormField>
            <FormField label="New password" htmlFor="newPassword">
              <Input
                id="newPassword"
                name="newPassword"
                type="password"
                autoComplete="new-password"
                minLength={MIN_PASSWORD_LENGTH}
                aria-describedby="newPassword-hint"
                required
              />
              <p id="newPassword-hint" className={styles.fieldHint}>
                {PASSWORD_HINT}
              </p>
            </FormField>
            <FormField label="Confirm new password" htmlFor="confirmPassword">
              <Input
                id="confirmPassword"
                name="confirmPassword"
                type="password"
                autoComplete="new-password"
                minLength={MIN_PASSWORD_LENGTH}
                required
              />
            </FormField>
            <div className={styles.formActions}>
              <Button type="submit" disabled={fetching}>
                {fetching ? "Saving…" : "Change password"}
              </Button>
            </div>
          </Form>

          <FormError className={styles.error}>{error}</FormError>
          {saved ? (
            <p className={styles.success}>
              Password changed. Other devices have been signed out.
            </p>
          ) : null}
        </SettingsSection>

        <ApiTokensSection />

        <SettingsSection
          title="Delete account"
          className={styles.danger}
          description={
            <>
              Your campaigns keep the notes, rolls and sessions you contributed,
              attributed to &ldquo;Deleted user&rdquo;. You can&rsquo;t undo
              this. If you own a campaign, transfer it to another member first.
            </>
          }
        >
          {confirmingDelete ? (
            <Form onSubmit={handleDeleteAccount}>
              <FormField label="Confirm your password" htmlFor="deletePassword">
                <Input
                  id="deletePassword"
                  name="deletePassword"
                  type="password"
                  autoComplete="current-password"
                  required
                />
              </FormField>
              <div className={styles.dangerActions}>
                <Button type="submit" variant="destructive" disabled={deleting}>
                  {deleting ? "Deleting…" : "Delete my account"}
                </Button>
                <Button
                  type="button"
                  variant="secondary"
                  onClick={() => {
                    setConfirmingDelete(false);
                    setDeleteError(null);
                  }}
                >
                  Cancel
                </Button>
              </div>
            </Form>
          ) : (
            <div className={styles.dangerActions}>
              <Button
                type="button"
                variant="destructive"
                onClick={() => setConfirmingDelete(true)}
              >
                Delete account
              </Button>
            </div>
          )}

          <FormError className={styles.error}>{deleteError}</FormError>
        </SettingsSection>
      </div>
    </main>
  );
}
