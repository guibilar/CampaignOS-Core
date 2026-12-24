import { useMemo, useState } from "react";
import { useLocation, useNavigate } from "react-router-dom";
import { useMutation, useQuery } from "urql";
import { Button, FormError, Tabs } from "@campaignos/ui";

import {
  CampaignsDocument,
  LogoutDocument,
  MeDocument,
  MyScenariosDocument,
} from "../gql/graphql";
import type { DashboardNoticeState } from "../components/CampaignAccessEndedListener";
import { CampaignListSection } from "../components/CampaignListSection";
import { CreateCampaignDialog } from "../components/CreateCampaignDialog";
import { CreateScenarioDialog } from "../components/CreateScenarioDialog";
import { ManageCampaignModal } from "../components/ManageCampaignModal";
import { ScenarioListSection } from "../components/ScenarioListSection";
import { formatGraphQLError } from "../lib/graphqlError";
import { LOGOUT_FAILED_MESSAGE, logoutAndReset } from "../lib/logout";
import styles from "./DashboardPage.module.css";

type Tab = "campaigns" | "scenarios";

const TAB_ITEMS = [
  { id: "campaigns", label: "Campaigns" },
  { id: "scenarios", label: "Scenarios" },
];

const TAB_COPY: Record<Tab, { title: string; lede: string }> = {
  campaigns: {
    title: "Campaigns",
    lede: "Your worlds, sessions, and story.",
  },
  scenarios: {
    title: "Scenarios",
    lede: "Reusable prep — start new campaigns from these.",
  },
};

export function DashboardPage() {
  const navigate = useNavigate();
  const location = useLocation();
  // Set when a campaign desktop sent the reader here because their access
  // ended under them (CampaignAccessEndedListener) — the desktop is gone, so
  // this is the one place left to say why.
  const notice =
    (location.state as DashboardNoticeState | null)?.notice ?? null;
  const [activeTab, setActiveTab] = useState<Tab>("campaigns");
  const [{ data: meData }] = useQuery({ query: MeDocument });
  const [
    { data: campaignsData, fetching, error: campaignsError },
    reexecuteCampaigns,
  ] = useQuery({
    query: CampaignsDocument,
  });
  const [
    { data: scenariosData, fetching: scenariosFetching, error: scenariosError },
    reexecuteScenarios,
  ] = useQuery({ query: MyScenariosDocument });
  const [{ fetching: loggingOut }, logout] = useMutation(LogoutDocument);
  const [logoutError, setLogoutError] = useState<string | null>(null);
  const [isCreateOpen, setCreateOpen] = useState(false);
  const [isCreateScenarioOpen, setCreateScenarioOpen] = useState(false);
  const [startFromScenarioId, setStartFromScenarioId] = useState<string | null>(
    null,
  );
  const [managingCampaignId, setManagingCampaignId] = useState<string | null>(
    null,
  );
  const [managingScenarioId, setManagingScenarioId] = useState<string | null>(
    null,
  );

  const currentUserId = meData?.me?.id;
  // Memoised for the `?? []` alone: a fresh empty array every render would
  // invalidate list-section memos below on every render.
  const campaigns = useMemo(
    () => campaignsData?.campaigns ?? [],
    [campaignsData?.campaigns],
  );
  const managingCampaign = campaigns.find(
    (campaign) => campaign.id === managingCampaignId,
  );
  const scenarios = useMemo(
    () => scenariosData?.myScenarios ?? [],
    [scenariosData?.myScenarios],
  );
  const managingScenario = scenarios.find(
    (scenario) => scenario.id === managingScenarioId,
  );

  async function handleLogout() {
    if (loggingOut) {
      return;
    }
    setLogoutError(null);
    if (!(await logoutAndReset(() => logout({})))) {
      setLogoutError(LOGOUT_FAILED_MESSAGE);
    }
  }

  function handleCreated() {
    setCreateOpen(false);
    setStartFromScenarioId(null);
    reexecuteCampaigns({ requestPolicy: "network-only" });
  }

  function handleManageClosed() {
    setManagingCampaignId(null);
    reexecuteCampaigns({ requestPolicy: "network-only" });
    // Manage can now spawn a scenario (Copy as scenario), so this list may
    // have grown too.
    reexecuteScenarios({ requestPolicy: "network-only" });
  }

  function handleScenarioManageClosed() {
    setManagingScenarioId(null);
    reexecuteScenarios({ requestPolicy: "network-only" });
  }

  const { title, lede } = TAB_COPY[activeTab];

  return (
    <main>
      <header className={styles.header}>
        <div>
          <h1>{title}</h1>
          <p className={styles.lede}>{lede}</p>
        </div>
        <div className={styles.headerActions}>
          {meData?.me?.role === "SYSADMIN" ? (
            <Button
              variant="secondary"
              onClick={() => navigate("/admin/users")}
            >
              Admin
            </Button>
          ) : null}
          {activeTab === "campaigns" ? (
            <Button onClick={() => setCreateOpen(true)}>New campaign</Button>
          ) : (
            <Button onClick={() => setCreateScenarioOpen(true)}>
              New scenario
            </Button>
          )}
          <Button variant="secondary" onClick={() => navigate("/account")}>
            Account
          </Button>
          <Button
            variant="secondary"
            onClick={handleLogout}
            disabled={loggingOut}
          >
            {loggingOut ? "Logging out…" : "Log out"}
          </Button>
        </div>
      </header>

      <FormError>{logoutError}</FormError>

      {notice ? (
        <div className={styles.notice} role="status">
          <span>{notice}</span>
          <Button
            variant="ghost"
            onClick={() =>
              navigate(location.pathname, { replace: true, state: null })
            }
          >
            Dismiss
          </Button>
        </div>
      ) : null}

      <Tabs
        className={styles.tabs}
        items={TAB_ITEMS}
        activeId={activeTab}
        onChange={(id) => setActiveTab(id as Tab)}
      >
        {/* A failed list query used to render as an ordinary empty state,
            which reads as "you have no campaigns" — say what actually
            happened instead of showing a silently empty list. */}
        {activeTab === "campaigns" && campaignsError ? (
          <FormError>
            {formatGraphQLError(campaignsError) ??
              "Couldn’t load your campaigns."}
          </FormError>
        ) : null}
        {activeTab === "scenarios" && scenariosError ? (
          <FormError>
            {formatGraphQLError(scenariosError) ??
              "Couldn’t load your scenarios."}
          </FormError>
        ) : null}
        {activeTab === "campaigns" && !campaignsError ? (
          <CampaignListSection
            campaigns={campaigns}
            fetching={fetching}
            currentUserId={currentUserId}
            onCreate={() => setCreateOpen(true)}
            onEnter={(campaignId) => navigate(`/campaigns/${campaignId}`)}
            onManage={(campaignId) => setManagingCampaignId(campaignId)}
          />
        ) : null}
        {activeTab === "scenarios" && !scenariosError ? (
          <ScenarioListSection
            scenarios={scenarios}
            fetching={scenariosFetching}
            currentUserId={currentUserId}
            onCreate={() => setCreateScenarioOpen(true)}
            onOpen={(scenarioId) => navigate(`/campaigns/${scenarioId}`)}
            onStartCampaign={(scenarioId) => {
              setStartFromScenarioId(scenarioId);
              setCreateOpen(true);
            }}
            onManage={(scenarioId) => setManagingScenarioId(scenarioId)}
          />
        ) : null}
      </Tabs>

      <CreateCampaignDialog
        open={isCreateOpen}
        onClose={() => {
          setCreateOpen(false);
          setStartFromScenarioId(null);
        }}
        onCreated={handleCreated}
        scenarios={scenarios}
        initialScenarioId={startFromScenarioId}
      />

      <CreateScenarioDialog
        open={isCreateScenarioOpen}
        onClose={() => setCreateScenarioOpen(false)}
        onCreated={(scenarioId) => {
          setCreateScenarioOpen(false);
          navigate(`/campaigns/${scenarioId}`);
        }}
      />

      {managingCampaign ? (
        <ManageCampaignModal
          open
          campaign={managingCampaign}
          onClose={() => setManagingCampaignId(null)}
          onUpdated={handleManageClosed}
          onArchived={handleManageClosed}
          onCopiedAsScenario={handleManageClosed}
        />
      ) : null}

      {managingScenario ? (
        <ManageCampaignModal
          open
          campaign={managingScenario}
          onClose={() => setManagingScenarioId(null)}
          onUpdated={handleScenarioManageClosed}
          onArchived={handleScenarioManageClosed}
        />
      ) : null}
    </main>
  );
}
