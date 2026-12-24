import { afterEach, beforeEach, describe, expect, it } from "vitest";
import crypto from "node:crypto";
import { decryptEmail, encryptEmail, hashEmailForLookup } from "./emailCrypto";

const ORIGINAL_ENCRYPTION_KEY = process.env.EMAIL_ENCRYPTION_KEY;
const ORIGINAL_HASH_KEY = process.env.EMAIL_HASH_KEY;

beforeEach(() => {
  process.env.EMAIL_ENCRYPTION_KEY = crypto.randomBytes(32).toString("base64");
  process.env.EMAIL_HASH_KEY = crypto.randomBytes(32).toString("base64");
});

afterEach(() => {
  process.env.EMAIL_ENCRYPTION_KEY = ORIGINAL_ENCRYPTION_KEY;
  process.env.EMAIL_HASH_KEY = ORIGINAL_HASH_KEY;
});

describe("encryptEmail / decryptEmail", () => {
  it("round-trips a plaintext email", () => {
    const ciphertext = encryptEmail("user@example.com");

    expect(ciphertext).not.toContain("user@example.com");
    expect(decryptEmail(ciphertext)).toBe("user@example.com");
  });

  it("produces different ciphertext for the same email on each call", () => {
    // The random IV is what makes it safe to store at all: identical
    // plaintext must not produce identical ciphertext, or a DB leak would
    // reveal which rows share an address even without decrypting either.
    const first = encryptEmail("user@example.com");
    const second = encryptEmail("user@example.com");

    expect(first).not.toBe(second);
    expect(decryptEmail(first)).toBe("user@example.com");
    expect(decryptEmail(second)).toBe("user@example.com");
  });

  it("throws when decrypting a tampered value", () => {
    const ciphertext = encryptEmail("user@example.com");
    const tampered = ciphertext.slice(0, -4) + "aaaa";

    expect(() => decryptEmail(tampered)).toThrow();
  });

  it("throws when decrypting under the wrong key", () => {
    const ciphertext = encryptEmail("user@example.com");

    process.env.EMAIL_ENCRYPTION_KEY = crypto
      .randomBytes(32)
      .toString("base64");

    expect(() => decryptEmail(ciphertext)).toThrow();
  });

  it("rejects an encryption key that isn't exactly 32 bytes once decoded", () => {
    process.env.EMAIL_ENCRYPTION_KEY =
      Buffer.from("too-short").toString("base64");

    expect(() => encryptEmail("user@example.com")).toThrow(/32-byte/);
  });

  it("rejects a missing encryption key", () => {
    delete process.env.EMAIL_ENCRYPTION_KEY;

    expect(() => encryptEmail("user@example.com")).toThrow(
      "Missing required environment variable: EMAIL_ENCRYPTION_KEY",
    );
  });
});

describe("hashEmailForLookup", () => {
  it("is deterministic for the same input", () => {
    expect(hashEmailForLookup("user@example.com")).toBe(
      hashEmailForLookup("user@example.com"),
    );
  });

  it("differs across inputs", () => {
    expect(hashEmailForLookup("user@example.com")).not.toBe(
      hashEmailForLookup("other@example.com"),
    );
  });

  it("differs across keys", () => {
    const first = hashEmailForLookup("user@example.com");

    process.env.EMAIL_HASH_KEY = crypto.randomBytes(32).toString("base64");

    expect(hashEmailForLookup("user@example.com")).not.toBe(first);
  });

  it("rejects a hash key shorter than 32 characters", () => {
    process.env.EMAIL_HASH_KEY = "short-key";

    expect(() => hashEmailForLookup("user@example.com")).toThrow(
      /at least 32 characters/,
    );
  });

  it("rejects a missing hash key", () => {
    delete process.env.EMAIL_HASH_KEY;

    expect(() => hashEmailForLookup("user@example.com")).toThrow(
      "Missing required environment variable: EMAIL_HASH_KEY",
    );
  });
});
