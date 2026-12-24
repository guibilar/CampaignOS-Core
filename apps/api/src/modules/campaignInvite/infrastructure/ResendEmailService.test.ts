import { beforeEach, describe, expect, it, vi } from "vitest";

const send = vi.fn();

vi.mock("resend", () => ({
  Resend: vi.fn().mockImplementation(function MockResend() {
    return { emails: { send: (...args: unknown[]) => send(...args) } };
  }),
}));

vi.mock("../../../config/env", () => ({
  RESEND_API_KEY: "re_test_key",
  RESEND_FROM_EMAIL: "no-reply@example.com",
}));

import { Resend } from "resend";
import { ResendEmailService } from "./ResendEmailService";

describe("ResendEmailService", () => {
  beforeEach(() => {
    vi.mocked(Resend).mockClear();
    send
      .mockReset()
      .mockResolvedValue({ data: { id: "email-1" }, error: null });
  });

  it("constructs the Resend client with the API key", () => {
    new ResendEmailService();

    expect(Resend).toHaveBeenCalledWith("re_test_key");
  });

  it("sends the invite email with a link and role in the body", async () => {
    const service = new ResendEmailService();

    await service.sendCampaignInvite({
      to: "invitee@example.com",
      campaignName: "The Ash Company War",
      role: "PLAYER",
      acceptUrl: "https://campaignos.example/invites/abc123",
    });

    expect(send).toHaveBeenCalledWith(
      expect.objectContaining({
        from: "no-reply@example.com",
        to: "invitee@example.com",
        subject: expect.stringContaining("The Ash Company War"),
        text: expect.stringContaining(
          "https://campaignos.example/invites/abc123",
        ),
        html: expect.stringContaining(
          "https://campaignos.example/invites/abc123",
        ),
      }),
    );
  });

  it("escapes HTML-significant characters in the campaign name", async () => {
    const service = new ResendEmailService();

    await service.sendCampaignInvite({
      to: "invitee@example.com",
      campaignName: '<script>alert("x")</script>',
      role: "OBSERVER",
      acceptUrl: "https://campaignos.example/invites/abc123",
    });

    const call = send.mock.calls[0][0];
    expect(call.html).not.toContain("<script>");
    expect(call.html).toContain("&lt;script&gt;");
  });

  // Unlike nodemailer's sendMail (which rejects), resend.emails.send
  // resolves with { data: null, error } on an API-level failure — this has
  // to be checked and re-thrown explicitly, or a bad API key/unverified
  // domain would silently no-op instead of surfacing to the caller.
  it("throws when Resend reports an error instead of silently no-opping", async () => {
    send.mockResolvedValue({
      data: null,
      error: {
        message: "Invalid API key",
        statusCode: 401,
        name: "invalid_api_key",
      },
    });
    const service = new ResendEmailService();

    await expect(
      service.sendCampaignInvite({
        to: "invitee@example.com",
        campaignName: "The Ash Company War",
        role: "PLAYER",
        acceptUrl: "https://campaignos.example/invites/abc123",
      }),
    ).rejects.toThrow("Invalid API key");
  });

  it("sends the admin invite email with a link", async () => {
    const service = new ResendEmailService();

    await service.sendAdminInvite({
      to: "invitee@example.com",
      acceptUrl: "https://campaignos.example/register/abc123",
    });

    expect(send).toHaveBeenCalledWith(
      expect.objectContaining({
        from: "no-reply@example.com",
        to: "invitee@example.com",
        text: expect.stringContaining(
          "https://campaignos.example/register/abc123",
        ),
        html: expect.stringContaining(
          "https://campaignos.example/register/abc123",
        ),
      }),
    );
  });

  it("throws when Resend reports an error for an admin invite", async () => {
    send.mockResolvedValue({
      data: null,
      error: {
        message: "Invalid API key",
        statusCode: 401,
        name: "invalid_api_key",
      },
    });
    const service = new ResendEmailService();

    await expect(
      service.sendAdminInvite({
        to: "invitee@example.com",
        acceptUrl: "https://campaignos.example/register/abc123",
      }),
    ).rejects.toThrow("Invalid API key");
  });

  it("sends the password reset email with a link", async () => {
    const service = new ResendEmailService();

    await service.sendPasswordReset({
      to: "user@example.com",
      resetUrl: "https://campaignos.example/reset-password/abc123",
    });

    expect(send).toHaveBeenCalledWith(
      expect.objectContaining({
        from: "no-reply@example.com",
        to: "user@example.com",
        text: expect.stringContaining(
          "https://campaignos.example/reset-password/abc123",
        ),
        html: expect.stringContaining(
          "https://campaignos.example/reset-password/abc123",
        ),
      }),
    );
  });

  it("throws when Resend reports an error for a password reset", async () => {
    send.mockResolvedValue({
      data: null,
      error: {
        message: "Invalid API key",
        statusCode: 401,
        name: "invalid_api_key",
      },
    });
    const service = new ResendEmailService();

    await expect(
      service.sendPasswordReset({
        to: "user@example.com",
        resetUrl: "https://campaignos.example/reset-password/abc123",
      }),
    ).rejects.toThrow("Invalid API key");
  });
});
