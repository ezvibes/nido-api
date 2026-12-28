# Nido MCP — Firenze v0.1 dev pilot

## Intent and status

One typed tool contract for Codex (local stdio) and future ChatGPT (remote Streamable HTTP). Nido, not the MCP adapter, owns the newsletter runtime, approved catalog, Gemini calls, run persistence and approval gates. This is a development-only adapter and offline-tested transport foundation, not a deployed or OAuth-enabled service. No existing scheduler, production configuration or newsletter prompt is changed.

## Local pilot

From the Nido repository root, with the existing root dependencies installed via the repository's usual npm workflow:

```sh
npm --prefix scripts/nido-mcp test
```

Tests use a fake upstream and real MCP SDK transports. A standalone clean dependency install was not validated; use the existing root lockfile and installed dependencies (SDK 1.32.1, Zod 4.6.5) for this pilot. Before integrating, run Nido's normal required tests and agent harness.

Use a short-lived Firebase **dev admin ID token** obtained through Nido's approved authenticated flow. The token must belong to the authorized human; do not substitute a Firebase service account, GCP access token, scheduler key or production identity. Inject the token into the Codex launch environment using a secure credential flow, not a plaintext config or command history. Refresh on expiry and restart the stdio session as necessary.

Example Codex local MCP configuration (replace paths with actual absolute paths):

```toml
[mcp_servers.nido_firenze]
command = "/absolute/path/to/node"
args = ["/absolute/path/to/nido-api/scripts/nido-mcp/server.mjs"]
env_vars = ["NIDO_ADMIN_ID_TOKEN"]
```

Use an approved CLI configuration workflow; this patch does not edit Codex config. The current adapter is pinned to the dev Cloud Run API, with redirect following disabled.

## Tool matrix

| Tool | Existing route | Effect |
|---|---|---|
| firenze_preview_sources | POST /api/newsletter/preview-sources | Approved data preview |
| firenze_generate_draft | POST /api/newsletter/generate-weekly | One dev Gemini draft run, explicit consent required |
| firenze_get_preferences | GET /api/newsletter/editorial-preferences | Editorial preferences |
| firenze_prior_week_rundown | GET /api/newsletter/rundown/prior-week | Prior-edition signals |
| firenze_list_runs | GET /api/agents/runs?agentKey=firenze | Recent run list |
| firenze_get_run | GET /api/agents/runs/:id | Single Firenze record, trace and status |

Use canonical Tuesday window keys in America/New_York. The generator forces approved DB catalog, disables raw external calendar feeds and forces no Beehiiv staging. No publish, resolve approval, replay, production switch, arbitrary API or shell callable. The explicit confirmGenerate input is a tool-level guard, **not** independently verified human consent: clients must ask the founder before dispatch. Generation has no automatic retries; timeout is ambiguous, so inspect recent runs before considering another invocation. The existing supervisor read routes expose a recent snapshot, not a durable history API.

## NYE dev acceptance (not yet performed through this MCP)

1. Verify MCP initialize and tools/list; exactly six tools.
2. Preview windowKey 2026-12-29; inspect approved concert IDs, effective window, dates and source links. Historical UI preview yielded 12 approved concerts, but this is not an assertion that the catalog has not changed.
3. Read active preferences and prior-week rundown. Use real supplied team observations only; omit recap if unavailable.
4. Obtain founder consent for a single dev generation. Call firenze_generate_draft with windowKey 2026-12-29 and confirmGenerate true; add only provided feature notes. No staging.
5. Capture the returned session ID; list recent Firenze runs and inspect the matching run. Record status, usage, output, approval state and any missing fields. A timeout does not authorize a retry.
6. Review against the human editorial checklist below. No third-party write.
7. Verify negative cases: expired or non-admin credentials, invalid Tuesday, attempted source or staging overrides, other-agent run ID.

## ChatGPT remote access — separate rollout gate

http.mjs provides an unmounted, disabled-by-default, stateless POST transport using the same six tools. It verifies the caller's short-lived dev admin token via the existing guarded run list. It is **not** an OAuth authorization server or resource-server implementation for ChatGPT. Do not publicly mount it yet.

Before inviting either client to use a hosted MCP endpoint:
- Review the existing Firebase identity integration and choose an approved OAuth authorization flow with per-user consent, issuer/audience/expiry validation, explicit scopes for read versus generation, and no shared admin identity. Implement protected resource and authorization metadata plus the applicable current MCP OAuth requirements.
- Bind a reviewed dev-only HTTPS /mcp endpoint to that authorization policy. Preserve server-side Nido permissions and separate human approval for every mutation; add strict identity-based quotas, audit records, redaction, body/response limits and safe origins.
- Replace synchronous generation dispatch with durable task receipt/idempotency and status polling where needed; enforce concurrent run limits and prevent duplicate billable jobs.
- Complete live authorized/unauthorized tests from Codex and ChatGPT separately before production rollout. Confirm endpoint visibility, tool discovery, preview, one approved dev run and review from each client. Explicitly obtain approval before changing prod or scheduler configuration.

## Editorial workflow and future extensions

Firenze generates; the founder and team own editorial judgement. München can verify event facts, but must not auto-approve or invent details. Introduce a structured announcement input with event/artist, official URL, announcement date and provenance (team, email, social or venue); validate facts before featuring. Current tool only accepts supported recap/featured/festival note fields; it does not yet support structured Just Announced inputs.

- Real team recap only, omitted if unavailable.
- Mandatory Just Announced when verified announcements exist; if none, report the gap rather than inventing events.
- Confirm artist lineup, venue, local show time, date, ticket availability/status and deep ticket URL from authoritative listing; distinguish unverified facts.
- Preserve all approved catalog entries, while keeping prose concise and mobile scannable. Feature links can move to Nido show listings after they are populated and verified; retain official ticket links. Do not switch calendar CTA before it works.
- Review every draft for voice, clarity, accurate show facts, meaningful subject/preview text, working links, mobile HTML length, sponsor disclosures and human approval. The weekly review skill should record corrections and feedback; update prompts deliberately with regression tests.
- Keep Sunday's existing scheduler as the single orchestrator when production-ready; no second scheduled job for MCP. Monday human review and Tuesday publication remain gated. Add only explicitly scoped tools for München and other agents after Firenze's live pilot.

## Google sign-in pilot for the existing Firebase admin

The CLI adapter `google-server.mjs` is an alternate stdio launcher. It reads the existing dev Firebase web project configuration, requests a Google access token from the user's existing gcloud session for an explicitly selected email, exchanges it via Google's documented Identity Platform signInWithIdp endpoint, validates local token claims, and checks the actual Nido admin guard. It refreshes Firebase credentials in memory before expiry. No access token, ID token or refresh token is printed or stored in MCP configuration. The Firebase web config path and email are not credentials. The Google token is sent only to Identity Platform, not Nido.

From the branch's working tree, with root dependencies already installed, run:

```sh
# Use the same existing Google account you use to sign in to Nido Dev.
# If that account isn't already in gcloud, sign in using the official Google flow:
gcloud auth login YOUR_EXISTING_NIDO_ADMIN_EMAIL
# Point at the existing local dev client .env if using a separate worktree:
export NIDO_DEV_FIREBASE_CONFIG=/absolute/path/to/nido-api/client/.env
bash scripts/nido-mcp/setup-google-mcp.sh YOUR_EXISTING_NIDO_ADMIN_EMAIL
```

The setup checks real dev authentication before registering the local MCP. On failure it does not change Codex configuration. It only performs a read-only run-list check, never generation. Restart Codex afterward; use preview before explicitly consenting to a single NYE generation. If Google rejects the gcloud token exchange (e.g., provider/client configuration), stop and design an approved Nido-specific OAuth flow rather than trying alternate accounts or bypassing auth. Google documents the OAuth credential exchange; acceptance of this particular gcloud credential by this Firebase project is not established until the live check passes. Use only an already-existing Nido account: autoCreate is deprecated on the API, and a new-user response causes the launcher to stop, not to approve it.

References: https://docs.cloud.google.com/identity-platform/docs/reference/rest/v1/accounts/signInWithIdp and https://firebase.google.com/docs/reference/rest/auth.
