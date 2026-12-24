import { InMemoryRateLimiter } from "./rateLimit";

/**
 * The process-wide rate limiter.
 *
 * One instance, because the counters only mean anything if every request
 * shares them — a per-module limiter would give each entry point its own
 * budget, which is the same as having none.
 *
 * It lives here rather than in context.ts so that reaching for it does not
 * mean importing the API's entire service graph. The /mcp route needs the
 * limiter and nothing else from that module, and an HTTP route that has to
 * instantiate every repository and service in the application just to throttle
 * a request is a route nobody can test cheaply.
 */
export const rateLimiter = new InMemoryRateLimiter();
