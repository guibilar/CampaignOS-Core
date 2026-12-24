import type { FormEvent } from "react";
import { useState } from "react";
import { useMutation, useQuery } from "urql";
import {
  Button,
  Checkbox,
  Form,
  FormError,
  FormField,
  Input,
  Select,
  SettingsSection,
} from "@campaignos/ui";

import type { ApiTokenScope } from "../gql/graphql";
import {
  CampaignsDocument,
  CreateApiTokenDocument,
  MyApiTokensDocument,
  RevokeAllApiTokensDocument,
  RevokeApiTokenDocument,
  RevokeApiTokensForClientDocument,
} from "../gql/graphql";
import { formatGraphQLError } from "../lib/graphqlError";
import { formatDate } from "../lib/timestamps";
import styles from "./ApiTokensSection.module.css";
import { endOfLocalDay, todayLocalDate } from "../lib/localDate";

type ApiToken = {
  id: string;
  name: string;
  scope: ApiTokenScope;
  campaignIds: string[];
  expiresAt?: string | null;
  isExpired: boolean;
  lastUsedAt?: string | null;
  revokedAt?: string | null;
  createdAt: string;
  clientId?: string | null;
};

/**
 * What a token can currently do, as one word. Revoked and expired are
 * deliberately distinct: both are dead, but only one of them is something
 * the owner did on purpose, and "expired" is the one that tells them to mint
 * a replacement rather than go hunting for who revoked it.
 */
function statusOf(token: ApiToken): "Revoked" | "Expired" | "Active" {
  if (token.revokedAt) {
    return "Revoked";
  }

  return token.isExpired ? "Expired" : "Active";
}

export function ApiTokensSection() {
  const [{ data, fetching: loading }, refetch] = useQuery({
    query: MyApiTokensDocument,
  });
  const [{ data: campaignData }] = useQuery({ query: CampaignsDocument });
  const [{ fetching: creating }, createToken] = useMutation(
    CreateApiTokenDocument,
  );
  const [, revokeToken] = useMutation(RevokeApiTokenDocument);
  const [, revokeClientTokens] = useMutation(RevokeApiTokensForClientDocument);
  const [, revokeAllTokens] = useMutation(RevokeAllApiTokensDocument);
  const [revokingId, setRevokingId] = useState<string | null>(null);
  const [confirmRevokeId, setConfirmRevokeId] = useState<string | null>(null);
  // "client:<id>" for one app's grants, "all" for every token — one confirm
  // at a time, the same pattern as the per-row revoke.
  const [confirmBulk, setConfirmBulk] = useState<string | null>(null);

  const [error, setError] = useState<string | null>(null);
  const [issued, setIssued] = useState<string | null>(null);
  const [restrictToCampaigns, setRestrictToCampaigns] = useState(false);
  const [selectedCampaigns, setSelectedCampaigns] = useState<string[]>([]);
  const [copied, setCopied] = useState(false);

  // Live tokens only, and bounded: `truncated` says the server held back
  // more, which the bulk revokes below still reach.
  const tokens = (data?.myApiTokens?.tokens ?? []) as ApiToken[];
  const truncated = data?.myApiTokens?.truncated ?? false;
  // An app approved on several devices holds one token per approval, so its
  // rows are offered a "revoke all from this app" alongside the single one.
  const tokensPerClient = new Map<string, number>();
  for (const token of tokens) {
    if (token.clientId) {
      tokensPerClient.set(
        token.clientId,
        (tokensPerClient.get(token.clientId) ?? 0) + 1,
      );
    }
  }
  const campaigns = campaignData?.campaigns ?? [];

  function toggleCampaign(id: string) {
    setSelectedCampaigns((current) =>
      current.includes(id)
        ? current.filter((value) => value !== id)
        : [...current, id],
    );
  }

  async function handleCreate(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError(null);
    setIssued(null);
    setCopied(false);

    // Ticking "Limit to specific campaigns" and choosing none must not fall
    // through: an empty list means *unrestricted* to the server, so the token
    // would silently reach every campaign — the opposite of what was asked.
    if (restrictToCampaigns && selectedCampaigns.length === 0) {
      setError("Choose at least one campaign, or turn the limit off.");
      return;
    }

    const form = event.currentTarget;
    const formData = new FormData(form);
    const expiresAt = String(formData.get("expiresAt") ?? "");

    const result = await createToken({
      input: {
        name: String(formData.get("name")),
        scope: formData.get("scope") as ApiTokenScope,
        // Only send ids when the restriction is actually on. An empty list
        // and "no list" mean the same thing to the server (unrestricted),
        // but sending a stale selection the user has since unticked would
        // not.
        campaignIds: restrictToCampaigns ? selectedCampaigns : [],
        expiresAt: expiresAt ? endOfLocalDay(expiresAt) : null,
        // A token outlives a password change and "log out everywhere", so
        // minting one asks for the password again — a borrowed session
        // alone must not be enough to leave a permanent credential behind.
        currentPassword: String(formData.get("currentPassword") ?? ""),
      },
    });

    if (result.error) {
      setError(formatGraphQLError(result.error) ?? null);
      return;
    }

    setIssued(result.data?.createApiToken.token ?? null);
    setRestrictToCampaigns(false);
    setSelectedCampaigns([]);
    form.reset();
    refetch({ requestPolicy: "network-only" });
  }

  async function handleRevoke(token: ApiToken) {
    if (revokingId) {
      return;
    }
    setError(null);
    setConfirmRevokeId(null);
    setRevokingId(token.id);

    const result = await revokeToken({ id: token.id });
    setRevokingId(null);

    if (result.error) {
      setError(formatGraphQLError(result.error) ?? null);
      return;
    }

    refetch({ requestPolicy: "network-only" });
  }

  async function handleBulkRevoke(target: string) {
    if (revokingId) {
      return;
    }
    setError(null);
    setConfirmBulk(null);
    setRevokingId(target);

    const result = target.startsWith("client:")
      ? await revokeClientTokens({ clientId: target.slice("client:".length) })
      : await revokeAllTokens({});
    setRevokingId(null);

    if (result.error) {
      setError(formatGraphQLError(result.error) ?? null);
      return;
    }

    refetch({ requestPolicy: "network-only" });
  }

  async function handleCopy() {
    if (!issued) {
      return;
    }

    try {
      await navigator.clipboard.writeText(issued);
      setCopied(true);
    } catch {
      // The browser refused (no permission, insecure context). The token is
      // still on screen to copy by hand.
      setError("Couldn't copy the token. Select it and copy it yourself.");
    }
  }

  function renderBulkRevoke(target: string, label: string) {
    if (confirmBulk === target) {
      return (
        <span className={styles.revokeConfirm}>
          <Button
            type="button"
            variant="destructive"
            disabled={revokingId !== null}
            onClick={() => handleBulkRevoke(target)}
          >
            {revokingId === target ? "Revoking…" : `Confirm: ${label}`}
          </Button>
          <Button
            type="button"
            variant="secondary"
            disabled={revokingId !== null}
            onClick={() => setConfirmBulk(null)}
          >
            Keep
          </Button>
        </span>
      );
    }
    return (
      <Button
        type="button"
        variant="secondary"
        disabled={revokingId !== null}
        onClick={() => setConfirmBulk(target)}
      >
        {label}
      </Button>
    );
  }

  return (
    <SettingsSection
      title="API tokens"
      description={
        <>
          Long-lived credentials for tools that act on your behalf, like an AI
          assistant connected over MCP. A token can never do more than you can —
          your campaign roles still apply — and you can narrow it further below.
        </>
      }
    >
      {issued ? (
        <div className={styles.issued} role="status">
          <p className={styles.issuedLede}>
            Copy this now. It won&rsquo;t be shown again.
          </p>
          <code className={styles.issuedToken}>{issued}</code>
          <div className={styles.issuedActions}>
            <Button type="button" onClick={handleCopy}>
              {copied ? "Copied" : "Copy"}
            </Button>
            <Button
              type="button"
              variant="secondary"
              onClick={() => setIssued(null)}
            >
              Done
            </Button>
          </div>
        </div>
      ) : null}

      <Form onSubmit={handleCreate}>
        <FormField label="Name" htmlFor="tokenName">
          <Input
            id="tokenName"
            name="name"
            placeholder="Claude Desktop — laptop"
            maxLength={100}
            required
          />
        </FormField>

        <FormField label="Access" htmlFor="tokenScope">
          <Select id="tokenScope" name="scope" defaultValue="READ_ONLY">
            <option value="READ_ONLY">Read only</option>
            <option value="READ_WRITE">Read and write</option>
          </Select>
        </FormField>

        <FormField label="Expires" htmlFor="tokenExpiresAt">
          <Input
            id="tokenExpiresAt"
            name="expiresAt"
            type="date"
            min={todayLocalDate()}
          />
        </FormField>
        <p className={styles.hint}>
          Leave blank for a token that never expires.
        </p>

        <Checkbox
          label="Limit to specific campaigns"
          checked={restrictToCampaigns}
          onChange={(event) => setRestrictToCampaigns(event.target.checked)}
        />

        {restrictToCampaigns ? (
          <fieldset className={styles.campaignList}>
            <legend className={styles.hint}>
              The token reaches only these. Choose at least one.
            </legend>
            {campaigns.map((campaign) => (
              <Checkbox
                key={campaign.id}
                label={campaign.name}
                checked={selectedCampaigns.includes(campaign.id)}
                onChange={() => toggleCampaign(campaign.id)}
              />
            ))}
          </fieldset>
        ) : null}

        <FormField
          label="Confirm with your password"
          htmlFor="tokenCurrentPassword"
        >
          <Input
            id="tokenCurrentPassword"
            name="currentPassword"
            type="password"
            autoComplete="current-password"
            required
          />
        </FormField>

        <div className={styles.formActions}>
          <Button type="submit" disabled={creating}>
            {creating ? "Creating…" : "Create token"}
          </Button>
        </div>
      </Form>

      <FormError className={styles.error}>{error}</FormError>

      {truncated ? (
        <p className={styles.hint} role="status">
          Showing your {tokens.length} newest active tokens. You have more than
          that — &ldquo;Revoke all from this app&rdquo; and &ldquo;Revoke all
          tokens&rdquo; reach the ones not listed too.
        </p>
      ) : null}

      {loading ? null : tokens.length === 0 ? (
        <p className={styles.empty}>You have no active tokens.</p>
      ) : (
        <ul className={styles.tokenList}>
          {tokens.map((token, index) => {
            const status = statusOf(token);
            // Offered once per app, on its newest row.
            const firstOfClient =
              token.clientId !== null &&
              token.clientId !== undefined &&
              tokens.findIndex((t) => t.clientId === token.clientId) === index;

            return (
              <li key={token.id} className={styles.token}>
                <div className={styles.tokenMain}>
                  <span className={styles.tokenName}>{token.name}</span>
                  <span className={styles.tokenMeta}>
                    {token.scope === "READ_ONLY" ? "Read only" : "Read/write"}
                    {" · "}
                    {token.campaignIds.length > 0
                      ? `${token.campaignIds.length} campaign${token.campaignIds.length === 1 ? "" : "s"}`
                      : "All campaigns"}
                    {" · "}
                    Last used {formatDate(token.lastUsedAt)}
                    {token.expiresAt
                      ? ` · Expires ${formatDate(token.expiresAt)}`
                      : null}
                  </span>
                </div>
                <span
                  className={
                    status === "Active"
                      ? styles.statusActive
                      : styles.statusDead
                  }
                >
                  {status}
                </span>
                {status === "Active" ? (
                  confirmRevokeId === token.id ? (
                    <span className={styles.revokeConfirm}>
                      <Button
                        type="button"
                        variant="destructive"
                        disabled={revokingId !== null}
                        onClick={() => handleRevoke(token)}
                      >
                        {revokingId === token.id
                          ? "Revoking…"
                          : "Confirm revoke"}
                      </Button>
                      <Button
                        type="button"
                        variant="secondary"
                        disabled={revokingId !== null}
                        onClick={() => setConfirmRevokeId(null)}
                      >
                        Keep
                      </Button>
                    </span>
                  ) : (
                    <Button
                      type="button"
                      variant="destructive"
                      disabled={revokingId !== null}
                      onClick={() => setConfirmRevokeId(token.id)}
                    >
                      Revoke
                    </Button>
                  )
                ) : null}
                {token.clientId &&
                firstOfClient &&
                (truncated || (tokensPerClient.get(token.clientId) ?? 0) > 1)
                  ? renderBulkRevoke(
                      `client:${token.clientId}`,
                      "Revoke all from this app",
                    )
                  : null}
              </li>
            );
          })}
        </ul>
      )}

      {tokens.length > 1 || truncated ? (
        <div className={styles.formActions}>
          {renderBulkRevoke("all", "Revoke all tokens")}
        </div>
      ) : null}
    </SettingsSection>
  );
}
