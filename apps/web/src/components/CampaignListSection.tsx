import { Button } from "@campaignos/ui";

import type { CampaignsQuery } from "../gql/graphql";
import { EntityCard } from "./EntityCard";
import type { EntityCardBadge } from "./EntityCard";
import { FilterableCardList } from "./FilterableCardList";
import type { CardListSortOption } from "./FilterableCardList";
import { ROLE_LABELS } from "../lib/campaignRoles";
import { systemName } from "../lib/knownSystems";
import { availableThemePresetKey } from "../lib/themePresets";
import { formatDate } from "../lib/timestamps";

type Campaign = CampaignsQuery["campaigns"][number];

const SORT_OPTIONS: readonly CardListSortOption<Campaign>[] = [
  {
    key: "name",
    label: "Name",
    compare: (a, b) => a.name.localeCompare(b.name),
  },
  {
    key: "lastPlayed",
    label: "Last played",
    compare: (a, b) =>
      (b.lastSessionAt ? Date.parse(b.lastSessionAt) : 0) -
      (a.lastSessionAt ? Date.parse(a.lastSessionAt) : 0),
  },
  {
    key: "members",
    label: "Members",
    compare: (a, b) => b.members.length - a.members.length,
  },
];

function formatLastPlayed(lastSessionAt: string | null): string {
  if (!lastSessionAt) {
    return "No sessions yet";
  }
  // lastSessionAt is a calendar date stored as UTC midnight. Formatting the
  // full timestamp would render the previous day for every viewer west of
  // UTC, so hand formatDate the bare yyyy-mm-dd, as SessionsWindow does.
  return `Last played ${formatDate(lastSessionAt.slice(0, 10))}`;
}

function campaignName(campaign: Campaign): string {
  return campaign.name;
}

function campaignKey(campaign: Campaign): string {
  return campaign.id;
}

export interface CampaignListSectionProps {
  campaigns: CampaignsQuery["campaigns"];
  fetching: boolean;
  currentUserId: string | undefined;
  onCreate: () => void;
  onEnter: (campaignId: string) => void;
  onManage: (campaignId: string) => void;
}

/**
 * The dashboard's "Campaigns" tab content — a thin config over
 * FilterableCardList, which owns the toolbar/empty-state/list shape shared
 * with ScenarioListSection.
 */
export function CampaignListSection({
  campaigns,
  fetching,
  currentUserId,
  onCreate,
  onEnter,
  onManage,
}: CampaignListSectionProps) {
  return (
    <FilterableCardList
      items={campaigns}
      fetching={fetching}
      loadingText="Loading campaigns…"
      searchPlaceholder="Search campaigns…"
      searchAriaLabel="Search campaigns"
      sortAriaLabel="Sort campaigns"
      sortOptions={SORT_OPTIONS}
      searchTextOf={campaignName}
      keyOf={campaignKey}
      emptyTitle="No campaigns yet"
      emptyBody="Create your first campaign to start building."
      emptyAction={<Button onClick={onCreate}>New campaign</Button>}
      renderCard={(campaign) => {
        const role = campaign.members.find(
          (member) => member.userId === currentUserId,
        )?.role;
        const system = systemName(campaign.systemId);
        const badges: EntityCardBadge[] = [
          ...(role
            ? [
                {
                  label: ROLE_LABELS[role],
                  title: "Your role in this campaign",
                },
              ]
            : []),
          ...(system ? [{ label: system, title: "Game system" }] : []),
        ];

        return (
          <EntityCard
            title={campaign.name}
            description={campaign.description}
            badges={badges}
            meta={`${campaign.members.length} ${
              campaign.members.length === 1 ? "member" : "members"
            } · ${formatLastPlayed(campaign.lastSessionAt)}`}
            theme={{
              presetKey: availableThemePresetKey(
                campaign.theme?.presetKey,
                campaign.systemId,
              ),
              backgroundImageUrl: campaign.theme?.backgroundImage?.url,
            }}
            actions={[
              ...(role === "OWNER"
                ? [
                    {
                      label: "Manage",
                      variant: "secondary" as const,
                      onClick: () => onManage(campaign.id),
                    },
                  ]
                : []),
              {
                label: "Enter",
                onClick: () => onEnter(campaign.id),
              },
            ]}
          />
        );
      }}
    />
  );
}
