import { Button } from "@campaignos/ui";

import type { MyScenariosQuery } from "../gql/graphql";
import { EntityCard } from "./EntityCard";
import { FilterableCardList } from "./FilterableCardList";
import type { CardListSortOption } from "./FilterableCardList";
import { systemName } from "../lib/knownSystems";
import { availableThemePresetKey } from "../lib/themePresets";
import { formatTimestamp } from "../lib/timestamps";

type Scenario = MyScenariosQuery["myScenarios"][number];

const SORT_OPTIONS: readonly CardListSortOption<Scenario>[] = [
  {
    key: "name",
    label: "Name",
    compare: (a, b) => a.name.localeCompare(b.name),
  },
  {
    key: "updatedAt",
    label: "Last updated",
    compare: (a, b) => Date.parse(b.updatedAt) - Date.parse(a.updatedAt),
  },
];

function scenarioName(scenario: Scenario): string {
  return scenario.name;
}

function scenarioKey(scenario: Scenario): string {
  return scenario.id;
}

export interface ScenarioListSectionProps {
  scenarios: MyScenariosQuery["myScenarios"];
  fetching: boolean;
  currentUserId: string | undefined;
  onCreate: () => void;
  onOpen: (scenarioId: string) => void;
  onStartCampaign: (scenarioId: string) => void;
  onManage: (scenarioId: string) => void;
}

/**
 * The dashboard's "Scenarios" tab content — a thin config over
 * FilterableCardList, which owns the toolbar/empty-state/list shape shared
 * with CampaignListSection.
 */
export function ScenarioListSection({
  scenarios,
  fetching,
  currentUserId,
  onCreate,
  onOpen,
  onStartCampaign,
  onManage,
}: ScenarioListSectionProps) {
  return (
    <FilterableCardList
      items={scenarios}
      fetching={fetching}
      loadingText="Loading scenarios…"
      searchPlaceholder="Search scenarios…"
      searchAriaLabel="Search scenarios"
      sortAriaLabel="Sort scenarios"
      sortOptions={SORT_OPTIONS}
      searchTextOf={scenarioName}
      keyOf={scenarioKey}
      emptyTitle="No scenarios yet"
      emptyBody="Build one from scratch, or open Manage on a campaign and copy its prep here."
      emptyAction={<Button onClick={onCreate}>New scenario</Button>}
      renderCard={(scenario) => {
        const system = systemName(scenario.systemId);
        const role = scenario.members.find(
          (member) => member.userId === currentUserId,
        )?.role;

        return (
          <EntityCard
            title={scenario.name}
            description={scenario.description}
            badges={system ? [{ label: system, title: "Game system" }] : []}
            meta={`Updated ${formatTimestamp(scenario.updatedAt)}`}
            theme={{
              presetKey: availableThemePresetKey(
                scenario.theme?.presetKey,
                scenario.systemId,
              ),
              backgroundImageUrl: scenario.theme?.backgroundImage?.url,
            }}
            actions={[
              ...(role === "OWNER"
                ? [
                    {
                      label: "Manage",
                      variant: "secondary" as const,
                      onClick: () => onManage(scenario.id),
                    },
                  ]
                : []),
              {
                label: "Open",
                variant: "secondary" as const,
                onClick: () => onOpen(scenario.id),
              },
              {
                label: "New campaign",
                onClick: () => onStartCampaign(scenario.id),
              },
            ]}
          />
        );
      }}
    />
  );
}
