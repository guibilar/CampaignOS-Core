#!/usr/bin/env bash
#
# Walks the whole OAuth 2.1 + MCP flow against a running CampaignOS and says
# what broke.
#
# The reason this exists as a script rather than a paragraph of curl commands:
# the flow has to be verified **through nginx**, not against the API's own
# port, and that is the one path nothing has exercised. Every OAuth endpoint
# was at one point served `index.html` by the SPA catch-all with a healthy
# 200 — discovery returned HTML, no client could parse it, and nothing looked
# wrong. Pointing this at :8080 instead of :4000 is the whole test.
#
#   ./verify-oauth.sh                          # against the API directly
#   ./verify-oauth.sh http://localhost:8080    # through nginx — the real check
#
# Needs an account to approve with; a seeded stack has one.
#
#   EMAIL=gm@campaignos.dev PASSWORD=password123456 ./verify-oauth.sh …
#
set -uo pipefail

BASE="${1:-http://localhost:4000}"
EMAIL="${EMAIL:-gm@campaignos.dev}"
PASSWORD="${PASSWORD:-password123456}"
REDIRECT="${REDIRECT:-https://client.example/cb}"

pass=0
fail=0

ok()   { printf '  \033[32m✓\033[0m %s\n' "$1"; pass=$((pass + 1)); }
bad()  { printf '  \033[31m✗\033[0m %s\n'"     %s\n" "$1" "$2"; fail=$((fail + 1)); }
step() { printf '\n\033[1m%s\033[0m\n' "$1"; }

# Content type as well as status: the failure this script was written for
# returned 200 with an HTML body, so a status check alone would have passed.
expect_json() {
  local label=$1 url=$2
  local out ctype code
  out=$(curl -s -m 10 -o /tmp/vo.body -w '%{http_code} %{content_type}' "$url")
  code=${out%% *}
  ctype=${out#* }

  if [ "$code" != "200" ]; then
    bad "$label" "expected 200, got $code"
  elif [[ "$ctype" != application/json* ]]; then
    bad "$label" "got $ctype — this is the SPA catch-all serving index.html, not the API"
  elif ! python3 -c 'import json,sys; json.load(open("/tmp/vo.body"))' 2>/dev/null; then
    bad "$label" "200 application/json but the body does not parse"
  else
    ok "$label"
  fi
}

gq() {
  curl -s -m 10 -X POST "$BASE/graphql" -H 'Content-Type: application/json' \
    ${2:+-H "Authorization: Bearer $2"} -d "$1"
}

jget() { python3 -c "import json,sys; d=json.load(sys.stdin); [d:=d[k] for k in '$1'.split('.')]; print(d)" 2>/dev/null; }

printf '\033[1mVerifying CampaignOS OAuth + MCP at %s\033[0m\n' "$BASE"

step "1. Discovery documents (RFC 9728 / RFC 8414)"
expect_json "protected-resource metadata is JSON" "$BASE/.well-known/oauth-protected-resource"
# The URL RFC 9728 §3 derives by inserting the well-known suffix between the
# host and the resource's path. A client that builds this itself, rather than
# following the 401's resource_metadata link, asks for this one and nothing
# else — and a deployment serving only the bare path answers it with the SPA's
# index.html and a healthy 200. That is invisible until a real client fails
# several steps later, which is how it was found.
expect_json "protected-resource metadata at the RFC 9728 path" "$BASE/.well-known/oauth-protected-resource/mcp"
expect_json "authorization-server metadata is JSON" "$BASE/.well-known/oauth-authorization-server"
# The same suffixed spelling for the authorization server. RFC 8414 derives
# that URL from the issuer, which here has no path, so this one is not strictly
# required — but clients build it from the MCP endpoint's path and do not fall
# back when it answers index.html. That is what actually broke in production.
expect_json "authorization-server metadata at the suffixed path" "$BASE/.well-known/oauth-authorization-server/mcp"

ISSUER=$(curl -s -m 10 "$BASE/.well-known/oauth-authorization-server" | jget issuer)
if [ -n "${ISSUER:-}" ]; then
  # WEB_ORIGIN is what publicOrigin() derives from, so a stack whose WEB_ORIGIN
  # names a different public origin advertises endpoints a client cannot reach.
  #
  # Only a hard failure through nginx: in a dev setup WEB_ORIGIN is the Vite
  # server and the API's own port is not the origin anyone is meant to use, so
  # a mismatch there is expected rather than wrong.
  if [ "$ISSUER" = "$BASE" ]; then
    ok "issuer matches the origin you reached ($ISSUER)"
  elif [ "$BASE" = "http://localhost:4000" ]; then
    printf '  \033[33m–\033[0m issuer is %s, not the API port you reached — expected in dev\n' "$ISSUER"
  else
    bad "issuer does not match the origin you reached" \
        "advertises $ISSUER, you asked $BASE — set WEB_ORIGIN to the origin clients use"
  fi
fi

step "2. The 401 that starts discovery"
CHALLENGE_HEADERS=$(curl -s -m 10 -i -X POST "$BASE/mcp" -H 'Content-Type: application/json' -d '{}')
if grep -qi '^HTTP/1.1 401' <<<"$CHALLENGE_HEADERS"; then ok "/mcp refuses an anonymous caller"; else
  bad "/mcp did not answer 401" "$(head -1 <<<"$CHALLENGE_HEADERS")"; fi
if grep -qi 'resource_metadata=' <<<"$CHALLENGE_HEADERS"; then ok "WWW-Authenticate carries resource_metadata"; else
  bad "no resource_metadata in the challenge" "a browser client has no way to find the auth server"; fi

step "3. Cross-origin access (a browser client fetches all of this)"
for path in /.well-known/oauth-protected-resource /.well-known/oauth-authorization-server; do
  if curl -s -m 10 -i -H 'Origin: https://claude.ai' "$BASE$path" | grep -qi '^access-control-allow-origin'; then
    ok "CORS on $path"
  else
    bad "no CORS on $path" "a browser discards the response; the flow never starts"
  fi
done
for path in /oauth/token /oauth/register /mcp; do
  code=$(curl -s -m 10 -o /dev/null -w '%{http_code}' -X OPTIONS -H 'Origin: https://claude.ai' \
    -H 'Access-Control-Request-Method: POST' "$BASE$path")
  if [ "$code" = "204" ]; then ok "preflight on $path"; else
    bad "preflight on $path returned $code" "a browser reads anything but 2xx as 'preflight failed'"; fi
done
if curl -s -m 10 -i -X POST "$BASE/mcp" -H 'Origin: https://claude.ai' -H 'Content-Type: application/json' -d '{}' \
   | grep -i '^access-control-expose-headers' | grep -qi 'www-authenticate'; then
  ok "WWW-Authenticate is exposed to JavaScript"
else
  bad "WWW-Authenticate is not exposed" "fetch() hides it, so discovery is invisible to the client"
fi

step "4. The consent page is served by the SPA, not the API"
code=$(curl -s -m 10 -o /tmp/vo.consent -w '%{http_code}' "$BASE/oauth/consent?client_id=x")
if [ "$BASE" = "http://localhost:4000" ]; then
  printf '  \033[33m–\033[0m skipped (only meaningful through nginx)\n'
elif [ "$code" = "200" ] && grep -qi '<html' /tmp/vo.consent; then
  ok "/oauth/consent falls through to the SPA"
else
  bad "/oauth/consent did not reach the SPA (got $code)" \
      "an /oauth/ prefix in nginx.conf would proxy it to the API, killing the one step a human sees"
fi

step "5. Dynamic client registration (RFC 7591)"
REG=$(curl -s -m 10 -X POST "$BASE/oauth/register" -H 'Content-Type: application/json' \
  -d "{\"client_name\":\"verify-oauth.sh\",\"redirect_uris\":[\"$REDIRECT\"]}")
CID=$(jget client_id <<<"$REG")
if [ -n "${CID:-}" ]; then ok "registered client $CID"; else
  bad "registration failed" "$(head -c 200 <<<"$REG")"; fi

if [ -z "${CID:-}" ]; then
  printf '\n\033[31mStopping: without a client the rest of the flow cannot run.\033[0m\n'
  exit 1
fi

REJECTED=$(curl -s -m 10 -X POST "$BASE/oauth/register" -H 'Content-Type: application/json' \
  -d '{"client_name":"x","redirect_uris":["http://evil.example/cb"]}')
if grep -q 'invalid_client_metadata' <<<"$REJECTED"; then ok "plain-http redirect_uri refused"; else
  bad "a plain-http redirect_uri was accepted" "$(head -c 200 <<<"$REJECTED")"; fi

step "6. Authorization request"
VERIFIER=$(python3 -c 'import secrets,base64;print(base64.urlsafe_b64encode(secrets.token_bytes(32)).rstrip(b"=").decode())')
CHAL=$(python3 -c "import hashlib,base64;print(base64.urlsafe_b64encode(hashlib.sha256('$VERIFIER'.encode()).digest()).rstrip(b'=').decode())")
ENC=$(python3 -c "import urllib.parse,sys;print(urllib.parse.quote('$REDIRECT',safe=''))")

LOC=$(curl -s -m 10 -o /dev/null -w '%{redirect_url}' \
  "$BASE/oauth/authorize?response_type=code&client_id=$CID&redirect_uri=$ENC&code_challenge=$CHAL&code_challenge_method=S256&state=verify")
if grep -q '/oauth/consent' <<<"$LOC"; then ok "redirects to the consent page"; else
  bad "did not redirect to consent" "got: ${LOC:-<no redirect>}"; fi

EVIL=$(curl -s -m 10 -o /dev/null -w '%{http_code} %{redirect_url}' \
  "$BASE/oauth/authorize?response_type=code&client_id=$CID&redirect_uri=https%3A%2F%2Fevil.example%2Fsteal&code_challenge=$CHAL&code_challenge_method=S256")
if [[ "$EVIL" == 400* ]]; then ok "an unregistered redirect_uri is refused without redirecting to it"; else
  bad "unregistered redirect_uri was not refused cleanly" "got: $EVIL — this is the open redirect"; fi

step "7. Consent and approval (as $EMAIL)"
JWT=$(gq "{\"query\":\"mutation{ login(input:{email:\\\"$EMAIL\\\",password:\\\"$PASSWORD\\\"}){ token } }\"}" | jget data.login.token)
if [ -n "${JWT:-}" ]; then ok "signed in"; else
  bad "could not sign in as $EMAIL" "set EMAIL/PASSWORD, or seed the stack"; printf '\n'; exit 1; fi

CONSENT=$(gq "{\"query\":\"{ oauthConsentRequest(clientId:\\\"$CID\\\", redirectUri:\\\"$REDIRECT\\\"){ clientName redirectHost } }\"}" "$JWT")
if grep -q 'verify-oauth.sh' <<<"$CONSENT"; then ok "consent screen names the client and its redirect host"; else
  bad "consent read failed" "$(head -c 200 <<<"$CONSENT")"; fi

APPROVE=$(gq "{\"query\":\"mutation{ approveOAuthAuthorization(input:{clientId:\\\"$CID\\\",redirectUri:\\\"$REDIRECT\\\",codeChallenge:\\\"$CHAL\\\",codeChallengeMethod:\\\"S256\\\",scope:READ_ONLY,state:\\\"verify\\\"}) }\"}" "$JWT")
CODE=$(python3 -c "
import json,sys,urllib.parse as u
d=json.load(sys.stdin)
print(u.parse_qs(u.urlparse(d['data']['approveOAuthAuthorization']).query)['code'][0])" <<<"$APPROVE" 2>/dev/null)
if [ -n "${CODE:-}" ]; then ok "approved, got an authorization code"; else
  bad "approval failed" "$(head -c 250 <<<"$APPROVE")"; printf '\n'; exit 1; fi

step "8. Token exchange"
BADX=$(curl -s -m 10 -X POST "$BASE/oauth/token" \
  -d "grant_type=authorization_code&code=$CODE&client_id=$CID&redirect_uri=$REDIRECT&code_verifier=wrong-verifier-wrong-verifier-wrong")
if grep -q 'invalid_grant' <<<"$BADX"; then ok "a wrong PKCE verifier is refused"; else
  bad "a wrong verifier was accepted" "$(head -c 200 <<<"$BADX")"; fi

TOK=$(curl -s -m 10 -X POST "$BASE/oauth/token" \
  -d "grant_type=authorization_code&code=$CODE&client_id=$CID&redirect_uri=$REDIRECT&code_verifier=$VERIFIER")
AT=$(jget access_token <<<"$TOK")
if [ -n "${AT:-}" ]; then ok "exchanged the code for an access token"; else
  bad "exchange failed" "$(head -c 250 <<<"$TOK")"; printf '\n'; exit 1; fi

REPLAY=$(curl -s -m 10 -X POST "$BASE/oauth/token" \
  -d "grant_type=authorization_code&code=$CODE&client_id=$CID&redirect_uri=$REDIRECT&code_verifier=$VERIFIER")
if grep -q 'invalid_grant' <<<"$REPLAY"; then ok "the code is single-use"; else
  bad "a replayed code was accepted" "$(head -c 200 <<<"$REPLAY")"; fi

step "9. The token actually drives MCP"
MCP=$(curl -s -m 20 -X POST "$BASE/mcp" -H "Authorization: Bearer $AT" \
  -H 'Content-Type: application/json' -H 'Accept: application/json, text/event-stream' \
  -d '{"jsonrpc":"2.0","id":1,"method":"tools/list"}')
N=$(python3 -c 'import json,sys;print(len(json.load(sys.stdin)["result"]["tools"]))' <<<"$MCP" 2>/dev/null)
if [ "${N:-0}" -gt 0 ]; then ok "tools/list returned $N tools"; else
  bad "tools/list failed" "$(head -c 250 <<<"$MCP")"; fi

CAMPS=$(gq '{"query":"{ campaigns { id name } }"}' "$AT")
if grep -q '"campaigns"' <<<"$CAMPS"; then ok "the token reads campaigns through GraphQL"; else
  bad "the token could not read campaigns" "$(head -c 200 <<<"$CAMPS")"; fi

# The approval above was READ_ONLY, so this must be refused. If it is not, the
# scope plugin is not seeing OAuth-issued tokens.
WRITE=$(gq '{"query":"mutation{ createCampaign(input:{name:\"verify-oauth scope probe\"}){ id } }"}' "$AT")
if grep -qi 'read-only' <<<"$WRITE"; then
  ok "a READ_ONLY grant is refused a mutation"
elif grep -q 'GRAPHQL_VALIDATION_FAILED' <<<"$WRITE"; then
  # The scope plugin runs after validation, so a malformed probe never reaches
  # it and would report a pass it did not earn.
  bad "the scope probe did not validate, so nothing was proven" "$(head -c 200 <<<"$WRITE")"
else
  bad "a READ_ONLY grant performed a mutation" "$(head -c 250 <<<"$WRITE")"
fi

step "10. It appears in the account page's token list, and revoking it works"
TID=$(gq '{"query":"{ myApiTokens { id name revokedAt } }"}' "$JWT" | python3 -c "
import json,sys
t=[x for x in json.load(sys.stdin)['data']['myApiTokens'] if x['name']=='verify-oauth.sh' and not x['revokedAt']]
print(t[0]['id'] if t else '')" 2>/dev/null)
if [ -n "${TID:-}" ]; then ok "listed as a normal API token, named after the client"; else
  bad "not found in myApiTokens" "a connected app should not be a separate concept"; fi

if [ -n "${TID:-}" ]; then
  gq "{\"query\":\"mutation{ revokeApiToken(id:\\\"$TID\\\") }\"}" "$JWT" >/dev/null
  AFTER=$(curl -s -m 10 -o /dev/null -w '%{http_code}' -X POST "$BASE/mcp" -H "Authorization: Bearer $AT" \
    -H 'Content-Type: application/json' -H 'Accept: application/json, text/event-stream' \
    -d '{"jsonrpc":"2.0","id":1,"method":"tools/list"}')
  if [ "$AFTER" = "401" ]; then ok "revoking it locks the token out of /mcp immediately"; else
    bad "a revoked token still reached /mcp (got $AFTER)" "revocation is not taking effect"; fi
fi

printf '\n\033[1m%d passed, %d failed\033[0m\n' "$pass" "$fail"
[ "$fail" -eq 0 ] || exit 1
