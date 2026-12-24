import type { GraphQLContext } from "../../../../graphql/context";
import { toGraphQLError } from "../../../../graphql/errors";
import { publishSessionsRevoked } from "../../../../graphql/liveOperations";
import {
  AUTH_EMAIL_RATE_LIMIT,
  AUTH_RATE_LIMIT,
  AUTH_RATE_WINDOW_MS,
} from "../../../../config/env";
import { requireWithinRateLimit } from "../../../../graphql/rateLimitGuard";
import { requirePasswordSession } from "../guards";
import { NotFoundError, ValidationError } from "@campaignos/domain";
import { MAX_CREDENTIAL_TOKEN_LENGTH } from "../../../../shared/credentialToken";

/** User.normalizeEmail's own cap; checked here because the limiter runs first. */
const MAX_EMAIL_LENGTH = 255;

function assertEmailLength(email: string): void {
  if (email.length > MAX_EMAIL_LENGTH) {
    throw new ValidationError("Email cannot exceed 255 characters.");
  }
}

export const Mutation = {
  login: async (
    _parent: unknown,
    args: { input: { email: string; password: string } },
    context: GraphQLContext,
  ) => {
    try {
      // Keyed on the submitted email rather than on a resolved account, so
      // the limiter can't be used to probe which addresses exist — the same
      // reason login compares against DUMMY_PASSWORD_HASH.
      const email = args.input.email.trim().toLowerCase();
      assertEmailLength(email);

      await requireWithinRateLimit(context, [
        {
          scope: "login:ip",
          value: context.clientIp,
          limit: AUTH_RATE_LIMIT,
          windowMs: AUTH_RATE_WINDOW_MS,
        },
        {
          // The tight per-address budget is keyed on the *source* as well as
          // the address. A bare email key made this limiter a
          // denial-of-service handle on any account whose address was known:
          // a handful of requests from anywhere spent the victim's whole
          // login budget and shut them out for the window, at no cost to the
          // attacker and with no credential needed. Including the IP means
          // one source can only ever spend its own share.
          //
          // clientIp goes first because it is server-derived (see
          // clientIp.ts) and can't contain the separator, so no crafted
          // address can collide with another pair's bucket.
          scope: "login:ip+email",
          value: `${context.clientIp}|${email}`,
          limit: AUTH_RATE_LIMIT,
          windowMs: AUTH_RATE_WINDOW_MS,
        },
        {
          // Kept, but deliberately loose: its job is to bound a *distributed*
          // guessing run against one address, which the per-source bucket
          // above cannot see. Set high enough that no realistic number of
          // honest sources behind one address can reach it, so it costs a
          // real user nothing while still capping a botnet.
          scope: "login:email",
          value: email,
          limit: AUTH_EMAIL_RATE_LIMIT,
          windowMs: AUTH_RATE_WINDOW_MS,
        },
      ]);

      const result = await context.authenticationService.login(args.input);
      context.setAuthCookie(result.token);
      return result;
    } catch (error) {
      toGraphQLError(error);
    }
  },

  registerUser: async (
    _parent: unknown,
    args: {
      input: {
        email: string;
        password: string;
        inviteToken: string;
        displayName?: string;
      };
    },
    context: GraphQLContext,
  ) => {
    try {
      assertEmailLength(args.input.email.trim());
      // Same answer an unknown token gets — a token this long was never issued.
      if (args.input.inviteToken.length > MAX_CREDENTIAL_TOKEN_LENGTH) {
        throw new NotFoundError("This invite is no longer valid.");
      }

      await requireWithinRateLimit(context, [
        {
          scope: "register:ip",
          value: context.clientIp,
          limit: AUTH_RATE_LIMIT,
          windowMs: AUTH_RATE_WINDOW_MS,
        },
        {
          scope: "register:token",
          value: args.input.inviteToken,
          limit: AUTH_RATE_LIMIT,
          windowMs: AUTH_RATE_WINDOW_MS,
        },
      ]);

      const result = await context.authenticationService.register(args.input);
      context.setAuthCookie(result.token);
      return result;
    } catch (error) {
      toGraphQLError(error);
    }
  },

  logout: async (_parent: unknown, _args: unknown, context: GraphQLContext) => {
    try {
      // An API token must not sign its owner out of every session: logout
      // bumps sessionsValidFrom, which kills the owner's browser sessions
      // too. A token that wants out burns itself with revokeApiToken. This is
      // still not a demand for a session — a caller with no user at all (an
      // expired cookie) passes straight through to the cookie clear below.
      if (context.currentUser) {
        requirePasswordSession(context);
      }

      // Cleared first, unconditionally: it is the part that must happen even
      // if the revocation write below fails, and it is all an unauthenticated
      // or already-expired caller needs — logging out is not an operation
      // that should start demanding a session to succeed.
      context.clearAuthCookie();

      const currentUser = context.currentUser;

      if (currentUser) {
        // Sessions are stateless JWTs, so dropping the cookie only stops the
        // *browser* from presenting the token — the token itself stays valid
        // for its full 8h, is returned to the client in AuthPayload.token,
        // and is accepted from an Authorization header (see context.ts). A
        // token copied off a shared machine therefore survived "log out"
        // entirely. Bumping sessionsValidFrom is the only lever that actually
        // invalidates it, the same one changePassword and the reset flow use.
        //
        // It signs the account out everywhere rather than on this device
        // alone, which is the honest reading of the word: a per-device logout
        // would need per-session state this design deliberately doesn't keep.
        currentUser.revokeSessions();
        // Only sessionsValidFrom: `currentUser` is the request-start
        // snapshot, and writing it whole would undo a ban (or anything
        // else) committed since.
        await context.userRepository.revokeSessions(
          currentUser.Id,
          currentUser.SessionsValidFrom,
        );
        // Every other open tab's socket closes now rather than on its next
        // event (see liveOperations.ts).
        publishSessionsRevoked(context, currentUser.Id.toString());
      }

      return true;
    } catch (error) {
      toGraphQLError(error);
    }
  },
};
