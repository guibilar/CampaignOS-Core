import { afterEach, describe, expect, it, vi } from "vitest";

/**
 * config/env.ts validates at *import* time and exports the results as
 * constants, so every case here has to load the module fresh against a reset
 * registry with the environment already stubbed — reassigning process.env
 * after the fact would test nothing.
 *
 * vitest.setup.ts fills in throwaway values for the required secrets, so each
 * test only has to stub the variable it is about.
 */
async function loadEnv(overrides: Record<string, string>): Promise<unknown> {
  vi.resetModules();

  for (const [name, value] of Object.entries(overrides)) {
    vi.stubEnv(name, value);
  }

  return import("./env");
}

afterEach(() => {
  vi.unstubAllEnvs();
  vi.resetModules();
});

describe("JWT_SECRET", () => {
  it("accepts a real secret", async () => {
    const env = (await loadEnv({
      JWT_SECRET: "PGx0aGlzIGlzIGEgcmVhbC1sb29raW5nIHNlY3JldD4=abcdef",
    })) as { JWT_SECRET: string };

    expect(env.JWT_SECRET).toBe(
      "PGx0aGlzIGlzIGEgcmVhbC1sb29raW5nIHNlY3JldD4=abcdef",
    );
  });

  it("rejects a missing value", async () => {
    await expect(loadEnv({ JWT_SECRET: "" })).rejects.toThrow(
      /Missing required environment variable: JWT_SECRET/,
    );
  });

  it("rejects a value shorter than 32 characters", async () => {
    await expect(loadEnv({ JWT_SECRET: "too-short" })).rejects.toThrow(
      /at least 32 characters/,
    );
  });

  /**
   * The regression this whole check exists for: the .env.example placeholder
   * was written to clear the 32-character floor (it is 40 characters), so
   * `cp .env.example .env` used to boot a stack whose signing key is a public
   * string in this repository.
   */
  it("rejects the literal .env.example placeholder despite its length", async () => {
    const placeholder = "change-me-to-something-at-least-32-chars";

    expect(placeholder.length).toBeGreaterThanOrEqual(32);
    await expect(loadEnv({ JWT_SECRET: placeholder })).rejects.toThrow(
      /placeholder/,
    );
  });

  it.each([
    "change-me-please-this-is-long-enough-ok",
    "CHANGEME-CHANGEME-CHANGEME-CHANGEME",
    "change_me_change_me_change_me_change_me",
    "prefix-changeme-suffix-padding-padding",
  ])("rejects the hand-edited placeholder variant %s", async (value) => {
    await expect(loadEnv({ JWT_SECRET: value })).rejects.toThrow(/placeholder/);
  });
});

describe("WEB_ORIGIN", () => {
  it.each([
    // The value apps/api/.env.example ships for local dev — it must keep
    // working, non-default port and all.
    "http://localhost:5173",
    "https://app.example.com",
    "http://127.0.0.1:8080",
  ])("accepts the exact origin %s", async (value) => {
    const env = (await loadEnv({ WEB_ORIGIN: value })) as {
      WEB_ORIGIN: string;
    };

    expect(env.WEB_ORIGIN).toBe(value);
  });

  it("rejects a missing value", async () => {
    await expect(loadEnv({ WEB_ORIGIN: "" })).rejects.toThrow(
      /Missing required environment variable: WEB_ORIGIN/,
    );
  });

  /**
   * The two that matter: useCORS substring-matches `*` and, on a hit,
   * reflects the caller's Origin back with Access-Control-Allow-Credentials
   * still set. Neither of these may be allowed to reach it.
   */
  it.each(["*", "https://*.example.com"])(
    "rejects the wildcard %s",
    async (value) => {
      await expect(loadEnv({ WEB_ORIGIN: value })).rejects.toThrow(
        /wildcards are not supported/,
      );
    },
  );

  it.each([
    "https://app.example.com/",
    "https://app.example.com/app",
    "https://app.example.com:443",
    "https://a.example.com,https://b.example.com",
  ])(
    "rejects %s, which would never match a browser's Origin header",
    async (value) => {
      await expect(loadEnv({ WEB_ORIGIN: value })).rejects.toThrow(
        /bare origin/,
      );
    },
  );

  it.each(["app.example.com", "not a url"])(
    "rejects the non-absolute value %s",
    async (value) => {
      await expect(loadEnv({ WEB_ORIGIN: value })).rejects.toThrow(
        /absolute origin/,
      );
    },
  );

  // Opaque-origin schemes serialise to the string "null", which would be
  // emitted verbatim as Access-Control-Allow-Origin.
  it("rejects a non-http(s) scheme", async () => {
    await expect(loadEnv({ WEB_ORIGIN: "foo://bar" })).rejects.toThrow(
      /bare origin/,
    );
  });
});

describe("UPLOADS_DIR", () => {
  it("falls back to <cwd>/uploads for the empty value .env.example ships", async () => {
    const env = (await loadEnv({ UPLOADS_DIR: "" })) as {
      UPLOADS_DIR: string;
    };

    expect(env.UPLOADS_DIR).toMatch(/[\\/]uploads$/);
  });
});

describe("PUBSUB_DRIVER", () => {
  it("defaults to memory when unset", async () => {
    const env = (await loadEnv({ PUBSUB_DRIVER: "" })) as {
      PUBSUB_DRIVER: string;
    };

    expect(env.PUBSUB_DRIVER).toBe("memory");
  });

  it("refuses an unknown value instead of falling back", async () => {
    await expect(loadEnv({ PUBSUB_DRIVER: "postgress" })).rejects.toThrow(
      /PUBSUB_DRIVER must be "memory" or "postgres"/,
    );
  });

  it("requires DATABASE_URL for the postgres driver", async () => {
    await expect(
      loadEnv({ PUBSUB_DRIVER: "postgres", DATABASE_URL: "" }),
    ).rejects.toThrow(/requires DATABASE_URL/);
  });
});

describe("IS_PRODUCTION", () => {
  it("is on when NODE_ENV is unset", async () => {
    const env = (await loadEnv({ NODE_ENV: "" })) as { IS_PRODUCTION: boolean };

    expect(env.IS_PRODUCTION).toBe(true);
  });

  it("is off only for an explicit development or test", async () => {
    for (const mode of ["development", "test"]) {
      const env = (await loadEnv({ NODE_ENV: mode })) as {
        IS_PRODUCTION: boolean;
      };
      expect(env.IS_PRODUCTION).toBe(false);
    }
  });
});
