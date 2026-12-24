import { createYoga, type Plugin } from "graphql-yoga";
import {
  getOperationAST,
  GraphQLError,
  NoFragmentCyclesRule,
  NoSchemaIntrospectionCustomRule,
  NoUnusedFragmentsRule,
  OperationTypeNode,
  parse,
  type ValidationRule,
} from "graphql";
import { createServer, IncomingMessage, ServerResponse } from "node:http";
import { PassThrough } from "node:stream";

import { schema } from "./schema";
import { createContext } from "./context";
import { maskDomainError } from "./errors";
import {
  IS_PRODUCTION,
  MAX_QUERY_COST,
  MAX_QUERY_DEPTH,
  UPLOADS_DIR,
  WEB_ORIGIN,
} from "../config/env";
import { isUploadsRequest, serveUpload } from "./uploadsStaticHandler";
import { isSharedImageRequest, serveSharedImage } from "./sharedImageHandler";
import { serveMcp } from "./mcpHandler";
import { isMcpRequest } from "./mcpRequest";
import { serveOAuth } from "./oauthHandler";
import { isOAuthNamespace } from "./oauthMetadata";
import { createMaxDepthRule } from "./queryDepth";
import { createMaxCostRule, createMaxFieldOccurrencesRule } from "./queryCost";
import { useApiTokenScope } from "./apiTokenScope";
import { isForeignBrowserRequest } from "./requestOrigin";
import { useRejectNulCharacters } from "./nulCharacters";
import { refuseAndDrain } from "./refuseAndDrain";

/**
 * Registers extra graphql-js validation rules. Yoga has no top-level option
 * for this, but envelop's onValidate hook hands us the rule list for the
 * request, which is the same seam its own plugins use.
 */
export function useValidationRules(rules: ValidationRule[]): Plugin {
  return {
    onValidate({ addValidationRule }) {
      for (const rule of rules) {
        addValidationRule(rule);
      }
    },
  };
}

/**
 * Tokens the GraphQL parser will read from one document before refusing it.
 *
 * apps/web's largest operation is under a hundred tokens and the MCP
 * server's are of the same order; string literals and variables count as one
 * token however long, so this never limits content. 5,000 is a fifty-fold
 * margin. What it bounds is the work graphql-js does on a document *before*
 * any of our rules can look at it — parsing is linear, but a body of
 * thousands of repeated fields is cheap to send and was costing seconds of
 * event loop per request in validation.
 */
export const MAX_QUERY_TOKENS = 5_000;

/**
 * Runs the document-size rules *before* graphql-js's standard ones, and stops
 * there if any of them fails.
 *
 * Registering them through useValidationRules put them in the same pass as
 * the specified rules, which visit together — so a document the cost rule
 * would refuse still went through every other rule first. One of those,
 * OverlappingFieldsCanBeMerged, is quadratic in the number of same-named
 * fields: `{ me{id} me{id} … }` repeated a few thousand times blocked the
 * event loop for seconds per request, unauthenticated, over HTTP and over
 * the WebSocket alike, while the cost error it was about to produce sat
 * waiting for it. Each rule here is linear (the cost rule memoizes fragment
 * costs; the depth rule only runs once cost has bounded the expansion), so a
 * refused document now costs one cheap walk per rule.
 *
 * The rules run one at a time, cheapest bound first, so a later rule only
 * ever sees a document the earlier ones accepted.
 */
export function usePreValidationRules(rules: ValidationRule[]): Plugin {
  return {
    onValidate({ validateFn, setValidationFn }) {
      setValidationFn((schema, documentAST, specifiedRules, ...rest) => {
        for (const rule of rules) {
          // validateFn rather than graphql-js's own import: it is the one
          // bound to the realm the schema was built in.
          const errors = validateFn(schema, documentAST, [rule]);
          if (errors.length > 0) {
            return errors;
          }
        }

        return validateFn(schema, documentAST, specifiedRules, ...rest);
      });
    },
  };
}

/**
 * Caps the number of tokens graphql-js will read from a document (see
 * MAX_QUERY_TOKENS). Set through the parse function itself, so it covers
 * every caller of the enveloped parse — yoga's HTTP pipeline and the
 * WebSocket transport, which parses through getEnveloped — rather than one
 * entry point.
 */
export function useParserLimits(maxTokens: number): Plugin {
  return {
    onParse({ parseFn, setParseFn }) {
      setParseFn((source, options) =>
        parseFn(source, { ...options, maxTokens }),
      );
    },
  };
}

/**
 * graphql-js hangs a "Did you mean X?" suggestion off validation errors for a
 * typo'd field, argument, type or enum value. That is a convenience in dev, but
 * in production it hands back schema names one probe at a time — the same
 * reconnaissance NoSchemaIntrospectionCustomRule exists to deny, leaking
 * straight through the validator's error text even with introspection off.
 *
 * Strips the suggestion tail, keeping the rest of the message (e.g. the field
 * the caller actually typed) so a legitimate typo still gets a usable error.
 * Messages with no suggestion are returned unchanged.
 */
const FIELD_SUGGESTION = /[.,]?\s*Did you mean\b.*$/s;

export function stripFieldSuggestion(message: string): string {
  return message.replace(FIELD_SUGGESTION, "");
}

/**
 * Refuses subscription operations sent over plain HTTP.
 *
 * Yoga serves them as server-sent events by default, and nothing here asked
 * it not to — but the slot a subscription takes (subscriptionLimit.ts) is
 * only reliably handed back by the WebSocket transport's cleanup. Over SSE it
 * waited on the generator's `finally`, which a quiet channel never reaches:
 * twenty abandoned streams held a user's whole allowance, and every real
 * subscription after that was refused. apps/web subscribes over graphql-ws
 * only, and that path executes through getEnveloped, which never runs this
 * hook — so this closes the HTTP door without touching the real one.
 *
 * Answered from onParams, before a context (and so a slot) exists. A
 * document that does not parse is left for the normal pipeline to report.
 */
export function useRejectHttpSubscriptions(): Plugin {
  return {
    onParams({ params, setResult }) {
      if (typeof params.query !== "string") {
        return;
      }

      let operation;
      try {
        operation = getOperationAST(
          parse(params.query, { maxTokens: MAX_QUERY_TOKENS }),
          params.operationName ?? undefined,
        );
      } catch {
        return;
      }

      if (operation?.operation === OperationTypeNode.SUBSCRIPTION) {
        setResult({
          errors: [
            new GraphQLError(
              "Subscriptions are served over the WebSocket transport only.",
              { extensions: { code: "BAD_REQUEST" } },
            ),
          ],
        });
      }
    },
  };
}

/**
 * Rewrites validation errors carrying a field suggestion. Runs in the
 * afterValidate seam (envelop hands us the validation error array and a setter
 * for it) so it touches only validation output — execution-error masking, which
 * graphql-yoga handles separately via maskedErrors, is left alone. Registered
 * only in production; dev keeps the suggestions for developer ergonomics.
 */
export function useMaskFieldSuggestions(): Plugin {
  return {
    onValidate() {
      return ({ result, setResult }) => {
        if (!Array.isArray(result) || result.length === 0) {
          return;
        }

        let changed = false;
        const masked = result.map((error) => {
          const message =
            typeof error?.message === "string" ? error.message : "";

          if (!message.includes("Did you mean")) {
            return error;
          }

          changed = true;
          const stripped = stripFieldSuggestion(message);

          if (error instanceof GraphQLError) {
            return new GraphQLError(stripped, {
              nodes: error.nodes,
              source: error.source,
              positions: error.positions,
              path: error.path,
              originalError: error.originalError ?? undefined,
              extensions: error.extensions,
            });
          }

          return new GraphQLError(stripped);
        });

        if (changed) {
          setResult(masked);
        }
      };
    },
  };
}

/**
 * The much tighter ceiling for a GraphQL request that is not a multipart
 * upload — every query and every mutation that carries no file.
 *
 * Sized from the largest legitimate JSON body rather than the upload cap: a
 * workspace save carries the layout (50k), presets (200k) and preferences
 * (10k) as JSON strings inside JSON, so roughly double that once escaped,
 * and a note body is at most 100k characters (up to 400KB of UTF-8).
 * Everything else is a few kilobytes. Two megabytes clears all of them with
 * room to spare, while leaving a parse-and-validate attack an eighth of the
 * room the upload cap gave it — useParserLimits and usePreValidationRules
 * above bound what a body may *cost*.
 */
export const MAX_JSON_REQUEST_BYTES = 2 * 1024 * 1024;

/**
 * The depth cap applies everywhere; introspection is only locked down in
 * production, where a full schema dump (including banUser, deleteUser and
 * every other SysAdmin mutation) is pure reconnaissance value. In
 * development it stays on so GraphiQL below still works.
 *
 * NoSchemaIntrospectionCustomRule ships with graphql-js, so this needs no
 * plugin package — the official @graphql-yoga/plugin-disable-introspection
 * peers on graphql ^15 || ^16 and this repo is on 17.
 */
export const preValidationRules: ValidationRule[] = [
  // Before the cost rule, because the cost rule only prices what an
  // operation reaches: a fragment no operation spreads was never costed at
  // all, yet the standard pass still validated it — so
  // `query { me { id } } fragment F on Query { me{id} ×1200 }` spent over
  // half a second in OverlappingFieldsCanBeMerged on the way to being
  // refused as "never used". Both rules are linear walks of the document.
  NoUnusedFragmentsRule,
  NoFragmentCyclesRule,
  // Breadth first: it is the bound that makes everything after it cheap. Depth
  // alone lets an alias-spammed or fan-out query through as long as it stays
  // shallow. Like the depth rule, this applies in every environment — a
  // shallow but enormous query is just as capable of overwhelming a dev
  // database.
  createMaxCostRule(MAX_QUERY_COST),
  createMaxDepthRule(MAX_QUERY_DEPTH),
  createMaxFieldOccurrencesRule(),
];

const standardPassRules: ValidationRule[] = [
  ...(IS_PRODUCTION ? [NoSchemaIntrospectionCustomRule] : []),
];

/** Every custom rule the API applies, whichever pass runs it. */
export const validationRules: ValidationRule[] = [
  ...preValidationRules,
  ...standardPassRules,
];

export const yoga = createYoga<{ req: IncomingMessage; res: ServerResponse }>({
  schema,
  context: createContext,
  // Yoga serves the interactive IDE at GET /graphql by default, and nginx
  // proxies /graphql straight through — so without this a deployment ships
  // a working query console to anyone who visits it.
  graphiql: !IS_PRODUCTION,
  cors: {
    // An array rather than the bare string, to state allowlist semantics
    // explicitly. @whatwg-node/server's useCORS treats a string option as a
    // haystack — `corsOptions.origin.includes('*')` is a substring test on a
    // string but an exact-element test on an array — so the array form cannot
    // be turned into reflect-any-origin by a value that merely *contains* an
    // asterisk. config/env.ts already rejects such values at boot; this is the
    // second lock on the same door, since the failure mode is silent and the
    // credentials flag below is on.
    origin: [WEB_ORIGIN],
    credentials: true,
  },
  // Domain errors are mapped to their codes here, once, rather than relying on
  // every resolver remembering a try/catch. Without it envelop's default mask
  // turned any DomainError thrown outside one — six field resolvers did
  // exactly that — into "Unexpected error." with an INTERNAL_SERVER_ERROR
  // code, so an authorization failure was indistinguishable from a crash.
  maskedErrors: { maskError: maskDomainError },
  plugins: [
    useMultipartFieldLimits(MAX_JSON_REQUEST_BYTES),
    useParserLimits(MAX_QUERY_TOKENS),
    usePreValidationRules(preValidationRules),
    useValidationRules(standardPassRules),
    // Scope enforcement for API-token requests. Registered here, once, rather
    // than as a guard call in every mutation resolver — see apiTokenScope.ts.
    useApiTokenScope(),
    // U+0000 anywhere in the operation is bad input, refused before any
    // resolver can hand it to Postgres (which rejects it as a 500).
    useRejectNulCharacters(),
    useRejectHttpSubscriptions(),
    // Production only: keep graphql-js "Did you mean X?" field suggestions from
    // leaking schema names through validation errors. Dev keeps them.
    ...(IS_PRODUCTION ? [useMaskFieldSuggestions()] : []),
    // No CSRF-prevention plugin here. Yoga's useCSRFPrevention lives in
    // @graphql-yoga/plugin-csrf-prevention, which (like the disable-
    // introspection plugin noted above) peers on graphql ^15 || ^16 while
    // this repo is on 17 — and it works by demanding a custom request header
    // that apps/web's urql client does not send. The barrier is instead the
    // Origin / Sec-Fetch-Site check in requestListener below
    // (requestOrigin.ts): the schema's Upload scalars mean /graphql accepts
    // multipart/form-data, a CORS-simple content type a cross-origin form can
    // post with no preflight, and SameSite=Strict does not stop a sibling
    // subdomain from doing exactly that (see graphql/cookies.ts).
  ],
});

/**
 * Ceiling on a single request body, a little above the largest per-file cap —
 * LocalAudioStore's 15MB, which supersedes LocalImageStore's 5MB as the
 * binding one — to leave room for multipart framing and the operation itself.
 *
 * This is the check that actually runs *before* anything is buffered. By the
 * time a resolver holds a File, graphql-yoga has already parsed the multipart
 * body and the bytes are in memory — so the per-file size check in
 * LocalImageStore, while worth keeping, cannot be what prevents a 2GB upload
 * from exhausting the heap. Only rejecting at the transport can.
 *
 * nginx enforces the same limit in the deployed path (apps/web/nginx.conf),
 * but docker-compose also publishes the API's own port, so it cannot be
 * assumed that every request arrived through the proxy.
 */
export const MAX_REQUEST_BYTES = 16 * 1024 * 1024;

/**
 * Holds a multipart request's JSON fields to the JSON ceiling.
 *
 * A multipart request gets the 16MB body cap because it carries a file, but
 * the cap applied to the whole body — so a request merely *labelled*
 * multipart could carry a 16MB `operations` field, eight times what the
 * JSON path allows, and have it JSON-parsed. The file parts keep the large
 * ceiling; `operations` and `map` are held to MAX_JSON_REQUEST_BYTES before
 * they are parsed.
 *
 * A whole parser rather than a check in front of yoga's: the form body can be
 * read only once (the native Request does not cache it), so this reads it,
 * checks it, and does what yoga's own multipart parser does with it.
 */
export function useMultipartFieldLimits(maxFieldBytes: number): Plugin {
  const tooLarge = (field: string) =>
    new GraphQLError(
      `Multipart form field "${field}" exceeds ${maxFieldBytes} bytes.`,
      { extensions: { http: { status: 413 } } },
    );
  const parseField = (form: FormData, field: string): unknown => {
    const raw = form.get(field);
    if (raw == null) {
      return undefined;
    }
    if (typeof raw !== "string") {
      throw new GraphQLError(
        `Multipart form field "${field}" must be a string`,
      );
    }
    if (Buffer.byteLength(raw, "utf8") > maxFieldBytes) {
      throw tooLarge(field);
    }
    try {
      return JSON.parse(raw);
    } catch {
      throw new GraphQLError(
        `Multipart form field "${field}" must be a valid JSON string`,
      );
    }
  };

  return {
    onRequestParse({ request, setRequestParser }) {
      if (
        request.method !== "POST" ||
        !/^multipart\/form-data\b/i.test(
          request.headers.get("content-type") ?? "",
        )
      ) {
        return;
      }

      setRequestParser(async (req) => {
        let form: FormData;
        try {
          form = await req.formData();
        } catch (error) {
          // Same mapping yoga's own parser applies to the form body's limits,
          // plus the form parser's own per-field cap (1MB by default), which
          // it enforces before the field ever reaches parseField below.
          if (
            error instanceof Error &&
            /^(File size limit|Field (value|name) size) exceeded: /.test(
              error.message,
            )
          ) {
            throw new GraphQLError(error.message, {
              extensions: { http: { status: 413 } },
            });
          }
          throw error;
        }
        const operations = parseField(form, "operations");
        if (operations === undefined) {
          throw new GraphQLError('Missing multipart form field "operations"');
        }
        const map = parseField(form, "map") as
          Record<string, string[]> | undefined;
        for (const [fileIndex, paths] of Object.entries(map ?? {})) {
          const file = form.get(fileIndex);
          for (const path of Array.isArray(paths) ? paths : []) {
            setObjectPath(operations, String(path), file);
          }
        }
        return operations as never;
      });
    },
  };
}

/** Sets `value` at a dotted path ("variables.file", "0.variables.files.1"). */
function setObjectPath(target: unknown, path: string, value: unknown): void {
  const keys = path.split(".");
  let node = target as Record<string, unknown> | null;
  for (const [index, key] of keys.entries()) {
    if (node === null || typeof node !== "object") {
      return;
    }
    // Refuse prototype-chain keys outright: a client chooses these paths.
    if (key === "__proto__" || key === "constructor" || key === "prototype") {
      return;
    }
    if (index === keys.length - 1) {
      node[key] = value;
      return;
    }
    node = node[key] as Record<string, unknown> | null;
  }
}

function declaredLength(req: IncomingMessage): number {
  return Number(req.headers["content-length"]);
}

function exceedsMaxBody(req: IncomingMessage, limit: number): boolean {
  const declared = declaredLength(req);

  return Number.isFinite(declared) && declared > limit;
}

function isMultipart(req: IncomingMessage): boolean {
  return /^multipart\/form-data\b/i.test(req.headers["content-type"] ?? "");
}

/** The body ceiling for a request yoga will handle. */
function graphqlBodyLimit(req: IncomingMessage): number {
  return isMultipart(req) ? MAX_REQUEST_BYTES : MAX_JSON_REQUEST_BYTES;
}

const PAYLOAD_TOO_LARGE = {
  status: 413,
  headers: { "Content-Type": "text/plain" },
  body: "Payload too large",
  maxDiscardBytes: MAX_REQUEST_BYTES,
};

/**
 * Answers 413 for a body whose declared length is already over the limit.
 *
 * Through refuseAndDrain rather than a plain `res.end()`: closing the socket
 * while the client is still sending resets the connection, and the client
 * then sees the reset instead of the answer. The discard is bounded — a peer
 * still sending well past its own declared length is cut off — and nothing is
 * buffered.
 */
function refuseOversizedBody(req: IncomingMessage, res: ServerResponse): void {
  refuseAndDrain(req, res, PAYLOAD_TOO_LARGE);
}

/**
 * Whether the body's length cannot be trusted from the headers, so it has to
 * be measured as it streams.
 *
 * A finite Content-Length is enough on its own: Node reads exactly that many
 * body bytes off the socket and no more, so exceedsMaxBody() above — which
 * runs before a byte is buffered — is a complete check for those requests.
 * The gap is `Transfer-Encoding: chunked`, which carries no Content-Length at
 * all: `Number(undefined)` is NaN, exceedsMaxBody() sees nothing finite to
 * reject, and graphql-yoga then buffers the entire chunked body into memory.
 * Per HTTP/1.1 the only way to send a body with no usable Content-Length is
 * chunked framing, so "no finite length on a body-bearing method" is exactly
 * that case. GET/HEAD are spec'd to carry no body and are skipped.
 */
function bodyLengthIsUnknown(req: IncomingMessage): boolean {
  const method = (req.method ?? "GET").toUpperCase();

  if (method === "GET" || method === "HEAD") {
    return false;
  }

  return !Number.isFinite(Number(req.headers["content-length"]));
}

/**
 * Enforces a body ceiling (MAX_REQUEST_BYTES unless the caller passes a
 * tighter one) on a body whose length we could not read up front
 * (Transfer-Encoding: chunked), by counting bytes as they stream and refusing
 * the request the moment the running total crosses the cap. Returns the stream
 * graphql-yoga should read *in place of* `req`.
 *
 * The awkward part is that a node:http request stream is consumed once, and
 * yoga has to read this same body — so we cannot simply drain it here to count
 * it. Instead `req` is piped through a passthrough that carries the request
 * surface yoga reads off it (method, url, headers, socket); yoga reads the
 * passthrough while a byte counter sits on the original `req` alongside the
 * pipe. Once the count crosses the cap we tear the passthrough down so yoga
 * stops buffering, answer 413, and drain-and-discard the rest of the incoming
 * body.
 *
 * That final drain is a deliberate choice rather than an immediate
 * `req.destroy()`: resetting a connection mid-body tends to discard the 413 we
 * just wrote before the client ever reads it, so instead refuseAndDrain lets
 * the client's remaining bytes flow into a bit-bucket (no "data" handler
 * buffers them) and closes only when the client has stopped sending. Nothing
 * is buffered, so the heap-exhaustion DoS this exists to stop is fully closed;
 * the drain itself is bounded by one more MAX_REQUEST_BYTES of slack and by
 * REFUSAL_LINGER_MS before the socket is force-destroyed, so a peer that keeps
 * shouting past the 413 cannot hold the read side open forever.
 */
function guardStreamedBody(
  req: IncomingMessage,
  res: ServerResponse,
  limit: number = MAX_REQUEST_BYTES,
): IncomingMessage {
  const monitored = new PassThrough();

  // yoga's request adapter uses the object it is handed both as the readable
  // body and as the source of the request line and headers, so the passthrough
  // has to answer for all of them.
  Object.assign(monitored, {
    method: req.method,
    url: req.url,
    headers: req.headers,
    httpVersion: req.httpVersion,
    socket: req.socket,
  });

  let received = 0;

  const onData = (chunk: Buffer): void => {
    received += chunk.length;

    if (received <= limit) {
      return;
    }

    req.removeListener("data", onData);
    req.unpipe(monitored);

    // Answer now, then discard the remainder so the 413 is read before the
    // socket closes, without tolerating a peer that keeps streaming well past
    // the refusal. Only once the response has been ended is yoga's read of
    // the body torn down: the aborted-read error it raises produces a
    // response that sendNodeResponse then drops, because it bails on an
    // already-ended response. Torn down earlier, yoga would write that
    // response into the one still being held open here.
    refuseAndDrain(req, res, {
      ...PAYLOAD_TOO_LARGE,
      onSettled: () => monitored.destroy(),
    });
  };

  req.on("data", onData);
  req.pipe(monitored);

  return monitored as unknown as IncomingMessage;
}

function requestListener(req: IncomingMessage, res: ServerResponse): void {
  if (exceedsMaxBody(req, MAX_REQUEST_BYTES)) {
    refuseOversizedBody(req, res);
    return;
  }

  if (req.url && isUploadsRequest(req.url)) {
    serveUpload(req, res, UPLOADS_DIR).catch(() => {
      if (!res.headersSent) {
        res.writeHead(500);
      }
      res.end("Internal server error");
    });
    return;
  }

  // Its own namespace rather than a branch inside /uploads, because the two
  // route on different things: /uploads authorizes the path the caller typed,
  // this authorizes a signed grant and reads the path out of it. See
  // sharedImageHandler.ts.
  if (req.url && isSharedImageRequest(req.url)) {
    serveSharedImage(req, res, UPLOADS_DIR).catch(() => {
      if (!res.headersSent) {
        res.writeHead(500);
      }
      res.end("Internal server error");
    });
    return;
  }

  // MCP is served by this process rather than a container of its own. The
  // deciding factor was rate limiting: clientIp.ts is default-deny about
  // X-Forwarded-For and TRUSTED_PROXY_IPS names exactly one peer, so a
  // separate mcp service would have arrived as an untrusted peer and every
  // MCP user in the deployment would have shared one rate-limit bucket. In
  // here the caller's own connection is the one yoga sees. The tools still
  // reach this API only through GraphQL — see inProcessFetch.ts.
  // The OAuth 2.1 endpoints a browser-based MCP client discovers and walks
  // through before it ever reaches /mcp.
  // The namespace, not just the paths served. nginx proxies /.well-known/ and
  // /oauth/ wholesale so an unlisted spelling cannot be answered by the SPA
  // with a 200 and HTML; this is the other half — an unknown path under those
  // prefixes gets a real 404 from serveOAuth rather than falling through to
  // yoga and coming back as a GraphQL error.
  if (req.url && isOAuthNamespace(req.url)) {
    serveOAuth(req, res).catch(() => {
      if (!res.headersSent) {
        res.writeHead(500);
      }
      res.end("Internal server error");
    });
    return;
  }

  if (req.url && isMcpRequest(req.url)) {
    serveMcp(req, res).catch(() => {
      if (!res.headersSent) {
        res.writeHead(500);
      }
      res.end("Internal server error");
    });
    return;
  }

  // CORS preflights are left to yoga's CORS layer, which answers them; every
  // other request a browser sends from a page that isn't this app is refused
  // before it can act with the browser's cookie. See requestOrigin.ts.
  if (
    req.method !== "OPTIONS" &&
    isForeignBrowserRequest(req.headers, WEB_ORIGIN)
  ) {
    res.writeHead(403, { "Content-Type": "text/plain" });
    res.end("Cross-origin request refused");
    req.resume();
    return;
  }

  // A chunked body slips past the declared-length fast path above with no
  // Content-Length to inspect, so it has to be capped on the stream itself
  // before yoga buffers it. yoga then reads the monitored passthrough rather
  // than the raw request.
  const bodyLimit = graphqlBodyLimit(req);

  if (exceedsMaxBody(req, bodyLimit)) {
    refuseOversizedBody(req, res);
    return;
  }

  if (bodyLengthIsUnknown(req)) {
    yoga(guardStreamedBody(req, res, bodyLimit), res);
    return;
  }

  yoga(req, res);
}

export const server = createServer(requestListener);
