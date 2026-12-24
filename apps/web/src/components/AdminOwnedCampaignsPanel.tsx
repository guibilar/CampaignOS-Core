import { useState } from "react";
import { useMutation, useQuery } from "urql";
import { Button, EmptyState, FormError, Select } from "@campaignos/ui";

import {
  AdminOwnedCampaignsDocument,
  AdminTransferCampaignOwnershipDocument,
} from "../gql/graphql";
import { formatGraphQLError } from "../lib/graphqlError";
import styles from "./AdminOwnedCampaignsPanel.module.css";

export interface AdminOwnedCampaignsPanelProps {
  userId: string;
  email: string;
  onTransferred?: () => void;
}

/**
 * The campaigns a banned owner still holds, each with a picker of members
 * who could take it over. Only the owner holds MANAGE_MEMBERS, so once they
 * can't sign in this is the only way those campaigns get a manager again.
 */
export function AdminOwnedCampaignsPanel({
  userId,
  email,
  onTransferred,
}: AdminOwnedCampaignsPanelProps) {
  const [{ data, fetching, error }, reexecute] = useQuery({
    query: AdminOwnedCampaignsDocument,
    variables: { userId },
    requestPolicy: "network-only",
  });
  const [transferState, transfer] = useMutation(
    AdminTransferCampaignOwnershipDocument,
  );
  const [picked, setPicked] = useState<Record<string, string>>({});

  const campaigns = data?.adminOwnedCampaigns ?? [];

  async function handleTransfer(campaignId: string, campaignName: string) {
    const newOwnerId = picked[campaignId];
    if (!newOwnerId) {
      return;
    }
    if (
      !window.confirm(
        `Make the chosen member the owner of "${campaignName}"? ${email} becomes a Storyteller there.`,
      )
    ) {
      return;
    }
    const result = await transfer({ campaignId, userId: newOwnerId });
    if (!result.error) {
      reexecute({ requestPolicy: "network-only" });
      onTransferred?.();
    }
  }

  return (
    <div className={styles.panel}>
      <FormError>
        {formatGraphQLError(error) ?? formatGraphQLError(transferState.error)}
      </FormError>
      {fetching && !data ? (
        <EmptyState>Loading campaigns…</EmptyState>
      ) : campaigns.length === 0 && !error ? (
        <EmptyState>{email} owns no campaigns.</EmptyState>
      ) : (
        <ul className={styles.list}>
          {campaigns.map((campaign) => {
            const selectId = `reassign-${userId}-${campaign.id}`;
            return (
              <li key={campaign.id} className={styles.row}>
                <label htmlFor={selectId} className={styles.name}>
                  {campaign.name}
                </label>
                {campaign.candidates.length === 0 ? (
                  <span className={styles.note}>
                    No other member can take it over.
                  </span>
                ) : (
                  <>
                    <Select
                      id={selectId}
                      value={picked[campaign.id] ?? ""}
                      onChange={(event) =>
                        setPicked((prev) => ({
                          ...prev,
                          [campaign.id]: event.target.value,
                        }))
                      }
                    >
                      <option value="">Choose a new owner…</option>
                      {campaign.candidates.map((candidate) => (
                        <option key={candidate.userId} value={candidate.userId}>
                          {candidate.displayName} ({candidate.role})
                        </option>
                      ))}
                    </Select>
                    <Button
                      variant="secondary"
                      disabled={!picked[campaign.id] || transferState.fetching}
                      onClick={() => handleTransfer(campaign.id, campaign.name)}
                    >
                      Make owner
                    </Button>
                  </>
                )}
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
