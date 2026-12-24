import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

import { createSchema } from "graphql-yoga";

import { JSONScalar } from "./scalars/JSON";
import { withExecutionBudget } from "./executionBudget";
import { withChangeBroadcast } from "./changeBroadcast";
import {
  typeDefs as entityTypeDefs,
  resolvers as entityResolvers,
} from "../modules/entities/graphql";
import {
  typeDefs as authTypeDefs,
  resolvers as authResolvers,
} from "../modules/auth/graphql";
import {
  typeDefs as campTypeDefs,
  resolvers as campResolvers,
} from "../modules/campaigns/graphql";
import {
  typeDefs as tagTypeDefs,
  resolvers as tagResolvers,
} from "../modules/tags/graphql";
import {
  typeDefs as relationshipTypeDefs,
  resolvers as relationshipResolvers,
} from "../modules/relationships/graphql";
import {
  typeDefs as campaignMemberTypeDefs,
  resolvers as campaignMemberResolvers,
} from "../modules/campaignMembers/graphql";
import {
  typeDefs as noteTypeDefs,
  resolvers as noteResolvers,
} from "../modules/notes/graphql";
import {
  typeDefs as attachmentTypeDefs,
  resolvers as attachmentResolvers,
} from "../modules/attachments/graphql";
import {
  typeDefs as noteLinkTypeDefs,
  resolvers as noteLinkResolvers,
} from "../modules/noteLinks/graphql";
import {
  typeDefs as sessionTypeDefs,
  resolvers as sessionResolvers,
} from "../modules/sessions/graphql";
import {
  typeDefs as eventTypeDefs,
  resolvers as eventResolvers,
} from "../modules/events/graphql";
import {
  typeDefs as workspaceTypeDefs,
  resolvers as workspaceResolvers,
} from "../modules/workspace/graphql";
import {
  typeDefs as mapTypeDefs,
  resolvers as mapResolvers,
} from "../modules/map/graphql";
import {
  typeDefs as themeTypeDefs,
  resolvers as themeResolvers,
} from "../modules/theme/graphql";
import {
  typeDefs as diceRollTypeDefs,
  resolvers as diceRollResolvers,
} from "../modules/diceRolls/graphql";
import {
  typeDefs as chatTypeDefs,
  resolvers as chatResolvers,
} from "../modules/chat/graphql";
import {
  typeDefs as searchTypeDefs,
  resolvers as searchResolvers,
} from "../modules/search/graphql";
import {
  typeDefs as pluginStateTypeDefs,
  resolvers as pluginStateResolvers,
} from "../modules/pluginState/graphql";
import {
  typeDefs as campaignInviteTypeDefs,
  resolvers as campaignInviteResolvers,
} from "../modules/campaignInvite/graphql";
import {
  typeDefs as adminInviteTypeDefs,
  resolvers as adminInviteResolvers,
} from "../modules/adminInvite/graphql";
import {
  typeDefs as adminUserTypeDefs,
  resolvers as adminUserResolvers,
} from "../modules/adminUser/graphql";
import {
  typeDefs as passwordResetTypeDefs,
  resolvers as passwordResetResolvers,
} from "../modules/passwordReset/graphql";
import {
  typeDefs as accountTypeDefs,
  resolvers as accountResolvers,
} from "../modules/account/graphql";
import {
  typeDefs as scenarioTypeDefs,
  resolvers as scenarioResolvers,
} from "../modules/scenarios/graphql";
import {
  typeDefs as apiTokenTypeDefs,
  resolvers as apiTokenResolvers,
} from "../modules/apiToken/graphql";
import {
  typeDefs as oauthTypeDefs,
  resolvers as oauthResolvers,
} from "../modules/oauth/graphql";
import {
  typeDefs as systemTypeDefs,
  resolvers as systemResolvers,
} from "../modules/system/graphql";
import {
  typeDefs as counterTypeDefs,
  resolvers as counterResolvers,
} from "../modules/counters/graphql";
import {
  typeDefs as soundscapeTypeDefs,
  resolvers as soundscapeResolvers,
} from "../modules/soundscape/graphql";
import {
  typeDefs as timerTypeDefs,
  resolvers as timerResolvers,
} from "../modules/timers/graphql";
import {
  typeDefs as sheetChangeRequestTypeDefs,
  resolvers as sheetChangeRequestResolvers,
} from "../modules/sheetChangeRequests/graphql";
import {
  typeDefs as sharedImageTypeDefs,
  resolvers as sharedImageResolvers,
} from "../modules/sharedImages/graphql";
import {
  typeDefs as liveUpdateTypeDefs,
  resolvers as liveUpdateResolvers,
} from "../modules/liveUpdates/graphql";

const rootTypeDefs = readFileSync(
  join(dirname(fileURLToPath(import.meta.url)), "schema", "Root.graphql"),
  "utf-8",
);

export const schema = createSchema({
  typeDefs: [
    rootTypeDefs,
    ...entityTypeDefs,
    ...authTypeDefs,
    ...campTypeDefs,
    ...tagTypeDefs,
    ...relationshipTypeDefs,
    ...campaignMemberTypeDefs,
    ...noteTypeDefs,
    ...attachmentTypeDefs,
    ...noteLinkTypeDefs,
    ...sessionTypeDefs,
    ...eventTypeDefs,
    ...workspaceTypeDefs,
    ...mapTypeDefs,
    ...themeTypeDefs,
    ...diceRollTypeDefs,
    ...chatTypeDefs,
    ...searchTypeDefs,
    ...pluginStateTypeDefs,
    ...campaignInviteTypeDefs,
    ...adminInviteTypeDefs,
    ...adminUserTypeDefs,
    ...passwordResetTypeDefs,
    ...accountTypeDefs,
    ...scenarioTypeDefs,
    ...apiTokenTypeDefs,
    ...oauthTypeDefs,
    ...systemTypeDefs,
    ...counterTypeDefs,
    ...soundscapeTypeDefs,
    ...timerTypeDefs,
    ...sheetChangeRequestTypeDefs,
    ...sharedImageTypeDefs,
    ...liveUpdateTypeDefs,
  ],
  // Two wrappers, both applied once here rather than per module so a new
  // module cannot forget either.
  //
  // withExecutionBudget charges every field resolver's work against the
  // requesting context's budget — the guard that bounds the multiplicative
  // fan-out the schema's cycles allow (see executionBudget.ts).
  //
  // withChangeBroadcast publishes a `campaignDataChanged` ping after every
  // mutation that changes campaign data, so open windows re-read instead of
  // waiting to be refreshed by hand (see changeBroadcast.ts).
  resolvers: withExecutionBudget(
    withChangeBroadcast([
      { JSON: JSONScalar },
      entityResolvers,
      authResolvers,
      campResolvers,
      tagResolvers,
      relationshipResolvers,
      campaignMemberResolvers,
      noteResolvers,
      attachmentResolvers,
      noteLinkResolvers,
      sessionResolvers,
      eventResolvers,
      workspaceResolvers,
      mapResolvers,
      themeResolvers,
      diceRollResolvers,
      chatResolvers,
      searchResolvers,
      pluginStateResolvers,
      campaignInviteResolvers,
      adminInviteResolvers,
      adminUserResolvers,
      passwordResetResolvers,
      accountResolvers,
      scenarioResolvers,
      apiTokenResolvers,
      oauthResolvers,
      systemResolvers,
      counterResolvers,
      soundscapeResolvers,
      timerResolvers,
      sheetChangeRequestResolvers,
      sharedImageResolvers,
      liveUpdateResolvers,
    ]),
  ),
});
