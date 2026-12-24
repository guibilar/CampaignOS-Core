import { MIN_PASSWORD_LENGTH } from "@campaignos/domain";

// The server's rule (User.validatePlainPassword), re-exported so every
// password field states and enforces the same minimum. The account page used
// to say 6 while the server required 12, and the register and reset pages
// said nothing at all — each surfaced the rule only as a refusal after submit.
export { MIN_PASSWORD_LENGTH };

export const PASSWORD_HINT = `At least ${MIN_PASSWORD_LENGTH} characters.`;
