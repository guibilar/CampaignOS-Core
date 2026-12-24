import { randomUUID } from "node:crypto";
import { genSaltSync, hashSync } from "bcrypt-ts";

import { applyTestProcessEnv } from "./env";
import { TestUser } from "./client";
import type { ApiServer } from "./servers";

applyTestProcessEnv();

// Loaded after the environment above is in place: the database package reads
// DATABASE_URL and the email keys when it is first imported.
const database = await import("@campaignos/database");
const domain = await import("@campaignos/domain");

export const prisma = database.prisma;

export type Role =
  "OWNER" | "STORYTELLER" | "CO_STORYTELLER" | "PLAYER" | "OBSERVER";

const PASSWORD = "e2e-password-long-enough-1";
const passwordHash = hashSync(PASSWORD, genSaltSync(4));
const users = new database.PrismaUserRepository();

/**
 * Creates an account directly in the database — registration is invite-only
 * and the invite token only ever leaves the server by email — then signs in
 * over real HTTP so every later call carries a genuine session.
 */
export async function createUser(
  label: string,
  server: ApiServer,
): Promise<TestUser> {
  const email = `e2e-${label.toLowerCase()}-${randomUUID()}@example.com`;
  const user = domain.User.create({ email, password: passwordHash });
  await users.create(user);
  const testUser = new TestUser(
    label,
    email,
    PASSWORD,
    user.Id.toString(),
    server,
  );
  await testUser.login();
  return testUser;
}

export interface World {
  campaignId: string;
  owner: TestUser;
  storyteller: TestUser;
  p1: TestUser;
  p2: TestUser;
  all: TestUser[];
}

/**
 * The cast every scenario uses: an Owner, a Storyteller and two Players. The
 * campaign is created through GraphQL (which makes the caller OWNER); the
 * other memberships are inserted directly, since joining otherwise needs an
 * emailed invite token.
 */
export async function createWorld(
  server: ApiServer,
  options: { systemId?: string } = {},
): Promise<World> {
  const [owner, storyteller, p1, p2] = await Promise.all([
    createUser("Owner", server),
    createUser("Storyteller", server),
    createUser("P1", server),
    createUser("P2", server),
  ]);

  const { createCampaign } = await owner.gql<{
    createCampaign: { id: string };
  }>(
    `mutation($input: CreateCampaignDTO!) { createCampaign(input: $input) { id } }`,
    {
      input: {
        name: `e2e-${randomUUID()}`,
        ...(options.systemId ? { systemId: options.systemId } : {}),
      },
    },
  );
  const campaignId = createCampaign.id;

  await addMember(campaignId, storyteller, "STORYTELLER");
  await addMember(campaignId, p1, "PLAYER");
  await addMember(campaignId, p2, "PLAYER");

  return {
    campaignId,
    owner,
    storyteller,
    p1,
    p2,
    all: [owner, storyteller, p1, p2],
  };
}

export async function addMember(
  campaignId: string,
  user: TestUser,
  role: Role,
): Promise<void> {
  await prisma.campaignMember.create({
    data: { campaignId, userId: user.id, role },
  });
}

export async function disconnectAll(world: World): Promise<void> {
  await Promise.all(world.all.map((u) => u.disconnect()));
}
