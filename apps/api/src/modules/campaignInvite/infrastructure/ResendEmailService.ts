import { Resend } from "resend";
import {
  EmailService,
  SendAdminInviteParams,
  SendCampaignInviteParams,
  SendEmailChangeConfirmationParams,
  SendEmailChangedNoticeParams,
  SendPasswordResetParams,
} from "../application/EmailService";
import { RESEND_API_KEY, RESEND_FROM_EMAIL } from "../../../config/env";

const ROLE_LABELS: Record<SendCampaignInviteParams["role"], string> = {
  OWNER: "Owner",
  STORYTELLER: "Storyteller",
  CO_STORYTELLER: "Co-Storyteller",
  PLAYER: "Player",
  OBSERVER: "Observer",
};

export class ResendEmailService implements EmailService {
  private readonly resend: Resend;

  constructor() {
    this.resend = new Resend(RESEND_API_KEY);
  }

  async sendCampaignInvite(params: SendCampaignInviteParams): Promise<void> {
    const roleLabel = ROLE_LABELS[params.role];

    // resend.emails.send resolves with { data, error } rather than
    // rejecting on an API-level failure (invalid key, unverified domain,
    // etc.) — thrown here so a failed send surfaces the same way a
    // rejected nodemailer sendMail() used to.
    const { error } = await this.resend.emails.send({
      from: RESEND_FROM_EMAIL,
      to: params.to,
      // The only subject line carrying user-supplied text. Stripped of CR/LF
      // rather than escaped — this is a header, not markup, and Resend's
      // JSON API is what keeps a newline here from splicing in headers of
      // its own. Belt and braces, and it costs one call.
      subject: `You've been invited to join "${singleLine(params.campaignName)}" on CampaignOS`,
      text: `You've been invited to join "${params.campaignName}" as ${roleLabel}.\n\nAccept the invite: ${params.acceptUrl}\n\nThis link expires in 7 days.`,
      html: `<p>You've been invited to join <strong>${escapeHtml(params.campaignName)}</strong> as <strong>${escapeHtml(roleLabel)}</strong>.</p><p><a href="${escapeHtml(params.acceptUrl)}">Accept the invite</a></p><p>This link expires in 7 days.</p>`,
    });

    if (error) {
      throw new Error(
        `Resend failed to send campaign invite: ${error.message}`,
      );
    }
  }

  async sendAdminInvite(params: SendAdminInviteParams): Promise<void> {
    const { error } = await this.resend.emails.send({
      from: RESEND_FROM_EMAIL,
      to: params.to,
      subject: "You've been invited to CampaignOS",
      text: `You've been invited to create a CampaignOS account.\n\nAccept the invite: ${params.acceptUrl}\n\nThis link expires in 7 days.`,
      html: `<p>You've been invited to create a CampaignOS account.</p><p><a href="${escapeHtml(params.acceptUrl)}">Accept the invite</a></p><p>This link expires in 7 days.</p>`,
    });

    if (error) {
      throw new Error(`Resend failed to send admin invite: ${error.message}`);
    }
  }

  async sendPasswordReset(params: SendPasswordResetParams): Promise<void> {
    const { error } = await this.resend.emails.send({
      from: RESEND_FROM_EMAIL,
      to: params.to,
      subject: "Reset your CampaignOS password",
      text: `We received a request to reset your CampaignOS password.\n\nReset it here: ${params.resetUrl}\n\nThis link expires in 1 hour. If you didn't request this, you can ignore this email.`,
      html: `<p>We received a request to reset your CampaignOS password.</p><p><a href="${escapeHtml(params.resetUrl)}">Reset your password</a></p><p>This link expires in 1 hour. If you didn't request this, you can ignore this email.</p>`,
    });

    if (error) {
      throw new Error(`Resend failed to send password reset: ${error.message}`);
    }
  }

  async sendEmailChangeConfirmation(
    params: SendEmailChangeConfirmationParams,
  ): Promise<void> {
    const { error } = await this.resend.emails.send({
      from: RESEND_FROM_EMAIL,
      to: params.to,
      subject: "Confirm your new CampaignOS email",
      text: `Confirm this address to finish moving your CampaignOS account to it.\n\nConfirm here: ${params.confirmUrl}\n\nThis link expires in 1 hour. If you didn't request this, you can ignore this email.`,
      html: `<p>Confirm this address to finish moving your CampaignOS account to it.</p><p><a href="${escapeHtml(params.confirmUrl)}">Confirm your new email</a></p><p>This link expires in 1 hour. If you didn't request this, you can ignore this email.</p>`,
    });

    if (error) {
      throw new Error(
        `Resend failed to send email change confirmation: ${error.message}`,
      );
    }
  }

  async sendEmailChangedNotice(
    params: SendEmailChangedNoticeParams,
  ): Promise<void> {
    const { error } = await this.resend.emails.send({
      from: RESEND_FROM_EMAIL,
      to: params.to,
      subject: "Your CampaignOS email is being changed",
      text: `Someone requested moving your CampaignOS account to ${params.newEmail}.\n\nIf that wasn't you, change your password now — whoever asked may still have access to your account.`,
      html: `<p>Someone requested moving your CampaignOS account to ${escapeHtml(params.newEmail)}.</p><p>If that wasn't you, change your password now — whoever asked may still have access to your account.</p>`,
    });

    if (error) {
      throw new Error(
        `Resend failed to send email change notice: ${error.message}`,
      );
    }
  }
}

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

/**
 * Collapses anything that could break a mail header onto one line.
 *
 * A subject is not markup, so escapeHtml is the wrong tool for it — the
 * thing that matters in a header is CR/LF, which is how header injection
 * works when a value reaches SMTP unsanitized.
 */
function singleLine(value: string): string {
  return value.replace(/[\r\n]+/g, " ").trim();
}
