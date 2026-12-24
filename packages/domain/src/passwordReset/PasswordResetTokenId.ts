import { Id } from "../shared/Id";

export type PasswordResetTokenId = Id<"PasswordResetToken">;

export const PasswordResetTokenId = {
  create: (): PasswordResetTokenId => Id.create<"PasswordResetToken">(),
  fromString: (value: string): PasswordResetTokenId =>
    Id.fromString<"PasswordResetToken">(value),
};
