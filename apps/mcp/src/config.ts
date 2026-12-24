import { delimiter } from "node:path";

export interface StdioConfig {
  apiUrl: string;
  token: string;
  allowedRoots: string[];
  allowRemoteImages: boolean;
  allowedImageHosts: string[];
}

export const USAGE = `Configure this server with:
  CAMPAIGNOS_API_URL             the GraphQL endpoint, e.g. http://localhost:4000/graphql
  CAMPAIGNOS_TOKEN               an API token from the CampaignOS account settings page (starts with sfp_, or sfo_ for one issued through OAuth)
  CAMPAIGNOS_UPLOAD_ROOTS        optional, ${delimiter}-separated directories images may be uploaded from
  CAMPAIGNOS_IMAGE_HOSTS         optional, comma-separated hosts remote images may be fetched from (*.example.com allowed); default any public host
  CAMPAIGNOS_ALLOW_REMOTE_IMAGES optional, true/false (also 1/0, yes/no, on/off); default true. Set to false to refuse uploading images from a URL`;

/**
 * Thrown for a configuration mistake, as opposed to a runtime failure. The
 * binary prints these and exits rather than starting a server that cannot
 * possibly work.
 */
export class ConfigError extends Error {}

/**
 * Reads and validates the environment this server needs.
 *
 * Pure and exported so the failure messages are testable: this process runs
 * inside somebody else's AI client, where a silent exit is invisible and a
 * vague message is unactionable. Getting these wrong is the single most
 * likely thing to happen to a first-time user.
 */
export function readConfig(env: NodeJS.ProcessEnv): StdioConfig {
  const apiUrl = env.CAMPAIGNOS_API_URL?.trim();
  const token = env.CAMPAIGNOS_TOKEN?.trim();

  if (!apiUrl) {
    throw new ConfigError(`CAMPAIGNOS_API_URL is not set.\n\n${USAGE}`);
  }

  if (!token) {
    throw new ConfigError(`CAMPAIGNOS_TOKEN is not set.\n\n${USAGE}`);
  }

  // Catches the common first mistake: pasting a session JWT copied out of the
  // browser. That would authenticate for about eight hours and then start
  // failing for no visible reason.
  // sfo_ is the same credential minted through the OAuth flow; the API
  // accepts both, so refusing it here locked out anyone who had connected
  // that way.
  if (!token.startsWith("sfp_") && !token.startsWith("sfo_")) {
    throw new ConfigError(
      "CAMPAIGNOS_TOKEN does not look like an API token (expected it to start with sfp_ or sfo_). Create one on the account settings page rather than copying a session token from the browser.",
    );
  }

  return {
    apiUrl: validateApiUrl(apiUrl),
    token,
    allowedRoots: (env.CAMPAIGNOS_UPLOAD_ROOTS ?? "")
      .split(delimiter)
      .map((root) => root.trim())
      .filter(Boolean),
    // Defaults on, which is right for a process the user launched themselves:
    // the fetch leaves their own machine and reaches what their browser could.
    // Off is worth having anyway — a laptop on a network with reachable
    // internal services is a laptop where a model choosing URLs out of campaign
    // text is a bigger deal than it is on a home connection.
    allowRemoteImages: readBoolean(
      "CAMPAIGNOS_ALLOW_REMOTE_IMAGES",
      env.CAMPAIGNOS_ALLOW_REMOTE_IMAGES,
      true,
    ),
    // Optional: restrict remote image fetches to the hosts you keep art on.
    // A model choosing URLs could otherwise smuggle campaign text out in one.
    allowedImageHosts: (env.CAMPAIGNOS_IMAGE_HOSTS ?? "")
      .split(",")
      .map((host) => host.trim())
      .filter(Boolean),
  };
}

const TRUE_VALUES = new Set(["true", "1", "yes", "on"]);
const FALSE_VALUES = new Set(["false", "0", "no", "off"]);

/**
 * An on/off setting. Unset or blank is `fallback`; anything unrecognised is
 * refused rather than guessed at — "0" or "off" used to read as on, which for
 * a switch that exists to turn something off is the wrong way to fail.
 */
function readBoolean(
  name: string,
  raw: string | undefined,
  fallback: boolean,
): boolean {
  const value = (raw ?? "").trim().toLowerCase();

  if (value === "") {
    return fallback;
  }
  if (TRUE_VALUES.has(value)) {
    return true;
  }
  if (FALSE_VALUES.has(value)) {
    return false;
  }

  throw new ConfigError(
    `${name} must be true or false (or 1/0, yes/no, on/off), got "${raw}".\n\n${USAGE}`,
  );
}

const LOOPBACK_HOSTS = new Set(["localhost", "127.0.0.1", "[::1]"]);

/**
 * The API URL, checked now rather than at the first tool call. Every request
 * carries the token, so plain http is accepted only to this machine: over a
 * network it would send the credential in the clear.
 */
function validateApiUrl(raw: string): string {
  let url: URL;

  try {
    url = new URL(raw);
  } catch {
    throw new ConfigError(
      `CAMPAIGNOS_API_URL is not a valid URL: ${JSON.stringify(raw)}.\n\n${USAGE}`,
    );
  }

  if (url.protocol !== "https:" && url.protocol !== "http:") {
    throw new ConfigError(
      `CAMPAIGNOS_API_URL must be an http(s) URL, got ${url.protocol}.`,
    );
  }

  if (url.username || url.password) {
    throw new ConfigError(
      "CAMPAIGNOS_API_URL must not embed credentials; the token goes in CAMPAIGNOS_TOKEN.",
    );
  }

  if (url.protocol === "http:" && !LOOPBACK_HOSTS.has(url.hostname)) {
    throw new ConfigError(
      `CAMPAIGNOS_API_URL uses plain http to ${url.hostname}, which would send your API token unencrypted. Use https, or http only to localhost.`,
    );
  }

  return raw;
}
