/**
 * Seeding over the real GraphQL API, the way a client would — no database
 * shortcuts, so seeding exercises the same guards the UI does.
 */
import { deflateSync } from "node:zlib";

import { API_URL, ADMIN_EMAIL, CONTROL_URL, PASSWORD } from "./stack";

export type Gql = <T = Record<string, unknown>>(
  query: string,
  variables?: Record<string, unknown>,
) => Promise<T>;

export function gqlAs(token: string | null): Gql {
  return async (query, variables) => {
    const res = await fetch(API_URL, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        ...(token ? { authorization: `Bearer ${token}` } : {}),
      },
      body: JSON.stringify({ query, variables }),
    });
    const body = (await res.json()) as {
      data?: unknown;
      errors?: { message: string }[];
    };
    if (body.errors?.length) {
      throw new Error(
        `GraphQL error: ${body.errors.map((e) => e.message).join("; ")}\n${query}`,
      );
    }
    return body.data as never;
  };
}

export async function login(email: string, password = PASSWORD) {
  const data = await gqlAs(null)<{
    login: { token: string; user: { id: string } };
  }>(
    `mutation($input: LoginInput!) { login(input: $input) { token user { id } } }`,
    { input: { email, password } },
  );
  return { token: data.login.token, userId: data.login.user.id };
}

async function latestEmailText(to: string, since: number): Promise<string> {
  for (let i = 0; i < 40; i++) {
    const res = await fetch(
      `${CONTROL_URL}/_emails?to=${encodeURIComponent(to)}`,
    );
    const list = (await res.json()) as { text: string; at: number }[];
    const hit = list.filter((e) => e.at >= since).pop();
    if (hit) return hit.text;
    await new Promise((r) => setTimeout(r, 100));
  }
  throw new Error(`No email captured for ${to}`);
}

function tokenFromLink(text: string, path: string): string {
  const match = new RegExp(`${path}[/#]([^\\s"<]+)`).exec(text);
  if (!match) throw new Error(`No ${path} link in email: ${text}`);
  return match[1];
}

export type Account = {
  email: string;
  token: string;
  userId: string;
  campaignOsNumber: string;
  displayName: string;
};

let adminAccount: Account | null = null;

export async function admin(): Promise<Account> {
  if (adminAccount) return adminAccount;
  const { token, userId } = await login(ADMIN_EMAIL);
  const me = await gqlAs(token)<{
    me: { campaignOsNumber: string; displayName: string };
  }>(`{ me { campaignOsNumber displayName } }`);
  adminAccount = { email: ADMIN_EMAIL, token, userId, ...me.me };
  return adminAccount;
}

/** Admin invite -> captured email -> registerUser: the real sign-up path. */
export async function registerUser(
  email: string,
  displayName: string,
): Promise<Account> {
  const since = Date.now();
  await gqlAs((await admin()).token)(
    `mutation($input: CreateAdminInviteInput!) { createAdminInvite(input: $input) { id } }`,
    { input: { email } },
  );
  const inviteToken = tokenFromLink(
    await latestEmailText(email, since),
    "/register",
  );
  const data = await gqlAs(null)<{
    registerUser: {
      token: string;
      user: { id: string; campaignOsNumber: string; displayName: string };
    };
  }>(
    `mutation($input: RegisterUserInput!) { registerUser(input: $input) { token user { id campaignOsNumber displayName } } }`,
    { input: { email, password: PASSWORD, inviteToken, displayName } },
  );
  return {
    email,
    token: data.registerUser.token,
    userId: data.registerUser.user.id,
    campaignOsNumber: data.registerUser.user.campaignOsNumber,
    displayName: data.registerUser.user.displayName,
  };
}

export async function createCampaign(
  owner: Account,
  input: { name: string; systemId?: string; [key: string]: unknown },
): Promise<string> {
  const data = await gqlAs(owner.token)<{ createCampaign: { id: string } }>(
    `mutation($input: CreateCampaignDTO!) { createCampaign(input: $input) { id } }`,
    { input },
  );
  return data.createCampaign.id;
}

/** Campaign invite -> captured email -> acceptCampaignInvite. */
export async function addMember(
  owner: Account,
  campaignId: string,
  member: Account,
  role: "PLAYER" | "OBSERVER" | "STORYTELLER" | "CO_STORYTELLER",
) {
  const since = Date.now();
  await gqlAs(owner.token)(
    `mutation($input: CreateCampaignInviteInput!) { createCampaignInvite(input: $input) { id } }`,
    { input: { campaignId, campaignOsNumber: member.campaignOsNumber, role } },
  );
  const token = tokenFromLink(
    await latestEmailText(member.email, since),
    "/invites",
  );
  await gqlAs(member.token)(
    `mutation($token: String!) { acceptCampaignInvite(token: $token) { role } }`,
    { token },
  );
}

/** A uniquely-suffixed name, since campaign names are globally unique. */
let uniqueSeq = 0;
export function unique(prefix: string): string {
  uniqueSeq += 1;
  return `${prefix} ${Date.now().toString(36)}-${process.pid}-${uniqueSeq}`;
}

/** A real, decodable PNG (solid colour), small enough to upload anywhere. */
export function makePng(width = 64, height = 64, rgb = [200, 40, 40]): Buffer {
  const crcTable = Array.from({ length: 256 }, (_, n) => {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    return c >>> 0;
  });
  const crc = (buf: Buffer) => {
    let c = 0xffffffff;
    for (const b of buf) c = crcTable[(c ^ b) & 0xff] ^ (c >>> 8);
    return (c ^ 0xffffffff) >>> 0;
  };
  const chunk = (type: string, data: Buffer) => {
    const len = Buffer.alloc(4);
    len.writeUInt32BE(data.length);
    const td = Buffer.concat([Buffer.from(type), data]);
    const c = Buffer.alloc(4);
    c.writeUInt32BE(crc(td));
    return Buffer.concat([len, td, c]);
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8;
  ihdr[9] = 2;
  const row = Buffer.concat([
    Buffer.from([0]),
    Buffer.from(Array.from({ length: width }, () => rgb).flat()),
  ]);
  const raw = Buffer.concat(Array.from({ length: height }, () => row));
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk("IHDR", ihdr),
    chunk("IDAT", deflateSync(raw)),
    chunk("IEND", Buffer.alloc(0)),
  ]);
}

/** GraphQL multipart upload (the spec yoga implements). */
export async function uploadImage(
  token: string,
  mutation: "uploadEntityImage" | "uploadEventImage" | "uploadMapImage",
  idArg: "entityId" | "eventId" | "mapId",
  id: string,
  png: Buffer = makePng(),
) {
  const form = new FormData();
  form.append(
    "operations",
    JSON.stringify({
      query: `mutation($id: ID!, $file: Upload!) { ${mutation}(${idArg}: $id, file: $file) { id } }`,
      variables: { id, file: null },
    }),
  );
  form.append("map", JSON.stringify({ 0: ["variables.file"] }));
  form.append(
    "0",
    new Blob([new Uint8Array(png)], { type: "image/png" }),
    "pic.png",
  );
  const res = await fetch(API_URL, {
    method: "POST",
    headers: {
      authorization: `Bearer ${token}`,
      // yoga's CSRF prevention wants a non-simple header on multipart.
      "graphql-require-preflight": "1",
      "apollo-require-preflight": "true",
    },
    body: form,
  });
  const body = (await res.json()) as { errors?: { message: string }[] };
  if (body.errors?.length) {
    throw new Error(
      `upload failed: ${body.errors.map((e) => e.message).join("; ")}`,
    );
  }
}

/** A valid PCM WAV of silence. */
export function makeWav(seconds = 20, sampleRate = 8000): Buffer {
  const samples = seconds * sampleRate;
  const header = Buffer.alloc(44);
  header.write("RIFF", 0);
  header.writeUInt32LE(36 + samples, 4);
  header.write("WAVE", 8);
  header.write("fmt ", 12);
  header.writeUInt32LE(16, 16);
  header.writeUInt16LE(1, 20); // PCM
  header.writeUInt16LE(1, 22); // mono
  header.writeUInt32LE(sampleRate, 24);
  header.writeUInt32LE(sampleRate, 28);
  header.writeUInt16LE(1, 32);
  header.writeUInt16LE(8, 34);
  header.write("data", 36);
  header.writeUInt32LE(samples, 40);
  return Buffer.concat([header, Buffer.alloc(samples, 128)]);
}

export async function uploadAudioTrack(
  token: string,
  campaignId: string,
  name: string,
  seconds = 20,
): Promise<string> {
  const form = new FormData();
  form.append(
    "operations",
    JSON.stringify({
      query: `mutation($c: ID!, $file: Upload!, $d: Float!, $n: String) { uploadAudioTrack(campaignId: $c, file: $file, durationSeconds: $d, name: $n) { id } }`,
      variables: { c: campaignId, file: null, d: seconds, n: name },
    }),
  );
  form.append("map", JSON.stringify({ 0: ["variables.file"] }));
  form.append(
    "0",
    new Blob([new Uint8Array(makeWav(seconds))], { type: "audio/wav" }),
    "track.wav",
  );
  const res = await fetch(API_URL, {
    method: "POST",
    headers: {
      authorization: `Bearer ${token}`,
      "graphql-require-preflight": "1",
    },
    body: form,
  });
  const body = (await res.json()) as {
    data?: { uploadAudioTrack: { id: string } };
    errors?: { message: string }[];
  };
  if (body.errors?.length) {
    throw new Error(
      `audio upload failed: ${body.errors.map((e) => e.message).join("; ")}`,
    );
  }
  return body.data!.uploadAudioTrack.id;
}

// ---------------------------------------------------------------------------
// Scripted dice (TEST-ONLY seam — apps/api diceRolls/infrastructure/
// scriptedDice.ts). Each entry is one roll's die faces, in the order the API
// draws them: group by group, die by die. A Lanternfall check is two d10 faces.

/** Queues the faces of the next rolls the API makes, after any still queued. */
export async function scriptDice(...rolls: number[][]) {
  const res = await fetch(`${CONTROL_URL}/_dice`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ rolls }),
  });
  if (!res.ok) throw new Error(`scriptDice failed: ${res.status}`);
}

/** What is still queued — empty once every scripted roll has been made. */
export async function diceQueue(): Promise<number[][]> {
  return (await (await fetch(`${CONTROL_URL}/_dice`)).json()) as number[][];
}

export async function clearDice() {
  await fetch(`${CONTROL_URL}/_dice`, { method: "DELETE" });
}
