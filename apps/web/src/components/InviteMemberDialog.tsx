import type { ChangeEvent, FormEvent } from "react";
import { useEffect, useId, useRef, useState } from "react";
import { useMutation, useQuery } from "urql";
import {
  Button,
  Form,
  FormError,
  FormField,
  Input,
  Modal,
  Select,
  UserAvatar,
} from "@campaignos/ui";

import {
  CreateCampaignInviteDocument,
  UserByCampaignOsNumberDocument,
} from "../gql/graphql";
import type { CampaignRole } from "../gql/graphql";
import { resolveAvatarUrl } from "../lib/apiOrigin";
import { formatGraphQLError } from "../lib/graphqlError";
import { ROLES, ROLE_LABELS } from "../lib/campaignRoles";

// Ownership transfer has its own mutation — inviting someone directly as
// OWNER isn't a valid invite role.
const INVITABLE_ROLES = ROLES.filter((role) => role !== "OWNER");

// Matches User.CAMPAIGN_OS_NUMBER_LENGTH (packages/domain).
const CAMPAIGN_OS_NUMBER_LENGTH = 9;

export interface InviteMemberDialogProps {
  open: boolean;
  onClose: () => void;
  campaignId: string;
  onInvited: () => void;
}

export function InviteMemberDialog({
  open,
  onClose,
  campaignId,
  onInvited,
}: InviteMemberDialogProps) {
  const titleId = useId();
  const [campaignOsNumber, setCampaignOsNumber] = useState("");
  const [role, setRole] = useState<CampaignRole>("PLAYER");
  const [{ error, fetching }, createInvite] = useMutation(
    CreateCampaignInviteDocument,
  );
  // Only fires once a full-length number is typed — there's nothing useful
  // to look up before then, and it keeps every keystroke before that from
  // spamming a query.
  const [{ data: lookupData, fetching: lookingUp }] = useQuery({
    query: UserByCampaignOsNumberDocument,
    variables: { campaignId, campaignOsNumber },
    pause: campaignOsNumber.length !== CAMPAIGN_OS_NUMBER_LENGTH,
  });
  const openRef = useRef(open);
  useEffect(() => {
    openRef.current = open;
  }, [open]);

  // Resets the form fields when the dialog transitions to open, without an
  // effect: setState during render is what React's own guidance recommends
  // for "adjust state when a prop changes" (see You Might Not Need an
  // Effect) — it applies before the browser paints, so there's no flash of
  // the previous invite's values, and it avoids the extra render pass an
  // effect-based reset would cause.
  const [wasOpen, setWasOpen] = useState(open);
  // urql's mutation state has no reset, so the previous attempt's error would
  // greet the next opening; it's only shown once this opening has submitted.
  const [submitted, setSubmitted] = useState(false);
  if (open !== wasOpen) {
    setWasOpen(open);
    if (open) {
      setCampaignOsNumber("");
      setRole("PLAYER");
      setSubmitted(false);
    }
  }

  // Only trusted once the lookup for THIS exact number has resolved —
  // otherwise a still-in-flight request for a number the caller has since
  // edited could let a stale match slip through disabled={} below.
  const matchedUser =
    !lookingUp && campaignOsNumber.length === CAMPAIGN_OS_NUMBER_LENGTH
      ? (lookupData?.userByCampaignOsNumber ?? null)
      : null;

  function handleNumberChange(event: ChangeEvent<HTMLInputElement>) {
    setCampaignOsNumber(
      event.target.value.replace(/\D/g, "").slice(0, CAMPAIGN_OS_NUMBER_LENGTH),
    );
  }

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();

    if (!matchedUser) {
      return;
    }

    setSubmitted(true);
    const result = await createInvite({
      input: { campaignId, campaignOsNumber, role },
    });

    if (!openRef.current) {
      return;
    }

    if (result.data?.createCampaignInvite) {
      onInvited();
    }
  }

  return (
    <Modal open={open} onClose={onClose} labelledBy={titleId}>
      <h2 id={titleId}>Invite player</h2>
      <Form onSubmit={handleSubmit}>
        <FormError>{submitted ? formatGraphQLError(error) : null}</FormError>
        <FormField
          label="CampaignOS number"
          htmlFor="invite-campaign-os-number"
        >
          <Input
            id="invite-campaign-os-number"
            name="campaignOsNumber"
            inputMode="numeric"
            autoComplete="off"
            value={campaignOsNumber}
            onChange={handleNumberChange}
            required
          />
        </FormField>
        {campaignOsNumber.length === CAMPAIGN_OS_NUMBER_LENGTH && (
          <p>
            {lookingUp ? (
              "Looking up…"
            ) : matchedUser ? (
              <>
                <UserAvatar
                  displayName={matchedUser.displayName}
                  avatarUrl={resolveAvatarUrl(matchedUser.avatarUrl)}
                />{" "}
                Inviting {matchedUser.displayName}
              </>
            ) : (
              "No account found with that number."
            )}
          </p>
        )}
        <FormField label="Role" htmlFor="invite-role">
          <Select
            id="invite-role"
            name="role"
            value={role}
            onChange={(event) => setRole(event.target.value as CampaignRole)}
          >
            {INVITABLE_ROLES.map((invitableRole) => (
              <option key={invitableRole} value={invitableRole}>
                {ROLE_LABELS[invitableRole]}
              </option>
            ))}
          </Select>
        </FormField>
        <Button type="submit" disabled={fetching || lookingUp || !matchedUser}>
          Send invite
        </Button>
      </Form>
    </Modal>
  );
}
