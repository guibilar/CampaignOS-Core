import { CampaignRole } from "@campaignos/domain";

export interface SendCampaignInviteParams {
  to: string;
  campaignName: string;
  role: CampaignRole;
  acceptUrl: string;
}

export interface SendAdminInviteParams {
  to: string;
  acceptUrl: string;
}

export interface SendPasswordResetParams {
  to: string;
  resetUrl: string;
}

export interface SendEmailChangeConfirmationParams {
  to: string;
  confirmUrl: string;
}

export interface SendEmailChangedNoticeParams {
  to: string;
  newEmail: string;
}

export interface EmailService {
  sendCampaignInvite(params: SendCampaignInviteParams): Promise<void>;
  sendAdminInvite(params: SendAdminInviteParams): Promise<void>;
  sendPasswordReset(params: SendPasswordResetParams): Promise<void>;

  /** Sent to the *new* address — clicking it is what proves ownership. */
  sendEmailChangeConfirmation(
    params: SendEmailChangeConfirmationParams,
  ): Promise<void>;

  /**
   * Sent to the *old* address. Purely a heads-up: if the change wasn't the
   * owner's doing, this is the only place they'd find out while they still
   * control the account.
   */
  sendEmailChangedNotice(params: SendEmailChangedNoticeParams): Promise<void>;
}
