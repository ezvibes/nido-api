# Gemini 4 Neon Workflows, Implicit Prompt Caching Benchmark & Memory Hydration Budget

> **Scope:** GitHub Issue #275 — `cachedContentTokenCount` telemetry, static-first prompt prefix stability, tool output compaction, Agent Control Center cache hit % visibility, and bounded memory hydration across Firenze, Venezia, and Munchen.
>
> **Evidence Discipline:** This document explicitly separates **(A) measured offline harness results & deterministic pricing math** from **(B) live-API benchmark commands** that require maintainer-approved credentials and Cloud Run environment promotion.

---

## 1. Offline Harness Benchmark Report

Both offline verification harnesses were executed locally with zero network egress and zero paid API charges.

### 1.1 Newsletter & Agent Harness (`npm run test:newsletter:harness`)

- **Command:** `npm run test:newsletter:harness`
- **Outcome:** **PASS — 17 / 17 checks passed across 2 test suites** (`test/agent-harness/newsletter.spec.ts` and `test/agent-harness/ocr-benchmark.spec.ts`)
- **Mode:** `offline-fixture-replay` (mocked `@google/adk` Runner + in-memory PostgreSQL repository + draft-only in-memory Beehiiv transport)

| Scenario / Check Suite                                 | Result   | Expected Catalog Sources | Boundary Notes                                                                       |
| ------------------------------------------------------ | -------- | ------------------------ | ------------------------------------------------------------------------------------ |
| `broken-links`                                         | `passed` | 1                        | Known broken-link editorial warning preserved                                        |
| `catalog-boundaries`                                   | `passed` | 1                        | Unapproved / non-active concerts excluded                                            |
| `data-drought`                                         | `passed` | 0                        | No hallucinated events when catalog is empty                                         |
| `date-boundaries`                                      | `passed` | 2                        | Inclusive EST/UTC window filtering verified                                          |
| `ideal-weekend`                                        | `passed` | 3                        | Full draft payload + HTML block compilation                                          |
| `provider-failure`                                     | `passed` | 1                        | Clean error propagation; zero partial Beehiiv drafts                                 |
| Pre-flight linter & modular compiler guards (4 checks) | `passed` | —                        | Sanitizer guard, showtime syntax guard, co-author check, single HTML Top Picks block |
| Safety & credential checks (3 checks)                  | `passed` | —                        | Empty output rejection, missing key fail-fast, Beehiiv 401 non-retry                 |

### 1.2 Multimodal Poster OCR Offline Benchmark (`test/agent-harness/ocr-benchmark.spec.ts`)

- **Command:** `npx jest --config test/agent-harness/jest.config.json test/agent-harness/ocr-benchmark.spec.ts`
- **Outcome:** **PASS — 4 / 4 checks passed** (perfect match scoring, partial match scoring, hint-conflict preservation without silently overriding poster text, offline runner execution across 5 poster fixtures)

Measured offline `OCRBenchmarkRunner(true)` results across all 5 fixtures in `test/fixtures/posters/manifest.json`:

| Provider Strategy (Offline Fixture Replay)         | Fixtures | Precision | Recall | Multi-Event Recall | False Positive Rate | Simulated Latency | Reference Est. Cost / Poster |
| -------------------------------------------------- | -------: | --------: | -----: | -----------------: | ------------------: | ----------------: | ---------------------------: |
| Pure Cloud Vision (regex baseline)                 |        5 |     60.0% |  31.0% |               0.0% |               40.0% |            150 ms |                      $0.0015 |
| Pure Gemini Multimodal (`GeminiExtractionAdapter`) |        5 |    100.0% | 100.0% |             100.0% |                0.0% |            800 ms |                      $0.0025 |
| Hybrid Cascade (Vision + Gemini)                   |        5 |    100.0% | 100.0% |                  — |                0.0% |            950 ms |                      $0.0040 |

### 1.3 Measured Static Prefix Sizes (Prompt Cache Eligibility)

| Agent / Adapter                                      | Static Prefix Location                                                                                                                                                             | Measured Static Size                                                                         | Dynamic Tail Location                                                                                   |
| ---------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------- |
| **Firenze** (`NewsletterService.buildPrompt`)        | `.gemini/prompts/weekly_top_picks.md` (static instructions + output format) + `EDITORIAL TASTE PROFILE & VOICE GUIDELINES` + core artist/venue/festival rosters + ADK tool schemas | ~9,200+ chars (~2,300+ tokens before tool declarations); byte-for-byte invariant across runs | `### PER-RUN DYNAMIC CONTEXT` & `### VENUE SCOUT & CO-BILL CACHE` at the bottom                         |
| **Venezia** (`GeminiExtractionAdapter`)              | `POSTER_EXTRACTION_SYSTEM_INSTRUCTION` in `config.systemInstruction` + structured `responseSchema`                                                                                 | 1,803 chars (~451 text tokens) + schema tokens; zero per-request dates or hints              | `contents[0].text` (`Reference date: YYYY-MM-DD` + optional `User Context Hints`) + poster `inlineData` |
| **Munchen / Sync** (`GeminiConcertExtractorService`) | `buildPromptTemplate(policy)` at top of prompt                                                                                                                                     | Deterministic policy & JSON schema rules                                                     | `Sanitized calendar event JSON` at bottom                                                               |

---

## 2. Pricing & Token-Savings Model (Runtime API Tiers & Antigravity Workflows)

Nido's runtime cost estimator (`src/common/ai/gemini-usage.util.ts`) uses an **explicit model-and-provider pricing registry** keyed by exact normalized model ID for `provider === 'google-gemini'` (per published Google AI Studio pricing). Cached input reads receive a **90% cached-input discount** on supported Gemini 2.5 / 3.6 / 3.8 models. Any unlisted model (such as `gemini-flash-latest` or `gemini-4-neon`) or non-`google-gemini` provider preserves exact token counts and reports `estimatedCostUsd: 'unavailable'` rather than guessing via substring family matching.

### 2.1 Explicit Model Pricing Registry (`gemini-usage.util.ts`)

| Exact Model ID (`google-gemini`) | Effective Window / Prompt Tier | Standard Input ($/1M) | Cached Input ($/1M, 90% off) | Output ($/1M) | Example: 1M in (50% cached) / 0 out | Example: 10k in (80% cached) / 1k out |
| --- | --- | ---: | ---: | ---: | ---: | ---: |
| `gemini-3.6-flash`, `gemini-3.8-flash` | Standard tier through 2026-12-31 | $0.7500 | $0.0750 | $3.7500 | $0.4125 | $0.005850 |
| `gemini-3.6-flash`, `gemini-3.8-flash` | Standard tier starting 2027-01-01 | $1.5000 | $0.1500 | $7.5000 | $0.8250 | $0.011700 |
| `gemini-2.5-flash` | Standard tier | $0.3000 | $0.0300 | $2.5000 | $0.1650 | $0.003340 |
| `gemini-2.5-flash-lite` | Standard tier | $0.1000 | $0.0100 | $0.4000 | $0.0550 | $0.000500 |
| `gemini-2.5-pro` | `inputTokens <= 200,000` | $1.2500 | $0.1250 | $10.0000 | — | $0.013500 |
| `gemini-2.5-pro` | `inputTokens > 200,000` | $2.5000 | $0.2500 | $15.0000 | $1.3750 | — |
| Unlisted models / other providers | Any | `'unavailable'` | `'unavailable'` | `'unavailable'` | `'unavailable'` | `'unavailable'` |

_Formula verified by unit tests in `src/common/ai/gemini-usage.util.spec.ts`:_
$$\text{estimatedCostUsd} = \frac{(\text{inputTokens} - \text{cachedInputTokens}) \cdot R_{\text{in}} + \text{cachedInputTokens} \cdot R_{\text{cached}} + \text{outputTokens} \cdot R_{\text{out}}}{10^6}$$

### 2.2 Antigravity Workflow Tier Mapping (Gemini 4 Neon vs Carbon / Orchestrator)

| Workflow Role                                                                    | Recommended Antigravity Tier                      | Nido Runtime Counterpart                                                             | Primary Optimization Lever                                                                                                            |
| -------------------------------------------------------------------------------- | ------------------------------------------------- | ------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------- |
| Fast bounded engineering, QA inner loop, high-volume tool calls                  | **Gemini 4 Neon** (low-latency high-throughput)   | `GEMINI_MODEL` (`gemini-3.6-flash`) / `GEMINI_EXTRACTION_MODEL` (`gemini-3.8-flash`) | Static-first prompt prefix stability + tool payload compaction (`280`-char ceiling) + bounded memory hydration (`4,000`-char ceiling) |
| Deep architectural synthesis, multi-PR coordination, tricky root-cause debugging | **Carbon / Orchestrator** (higher-reasoning tier) | `pro` tier (when explicitly configured)                                              | Reserved for Frankfurt coordination, ADR design, and complex cross-layer reviews                                                      |

### 2.3 Required Live-API Verification Before Promoting Cloud Run Env Vars

Offline harness results and deterministic pricing math **do not** replace live Gemini API validation. Note that `src/scripts/benchmark-ocr-providers.ts` is currently **offline-only** (its `--online` code path is an unimplemented stub). Before promoting `GEMINI_MODEL` or `GEMINI_EXTRACTION_MODEL` in dev or production Cloud Run services, a maintainer must run live verification against the dev API and inspect persisted `agent_runs.usage_totals` via `GET /api/agents/ops/runs` and the Admin Agent Control Center (`/admin/agents`):

1. **Venezia poster ingestion (dev):** Upload two consecutive test posters via dev `POST /api/ingestion/uploads` (and queue extraction via `POST /api/ingestion/jobs`) with `GEMINI_EXTRACTION_MODEL` configured. Confirm extraction quality on the review queue and verify `agent_runs.usage_totals.cachedInputTokens` via `GET /api/agents/ops/runs` and `/admin/agents`.
2. **Firenze newsletter curation (dev):** Trigger two consecutive dev Firenze newsletter draft generations (`autoPushToBeehiiv: false`) with `GEMINI_MODEL` configured. Verify `GET /api/agents/ops/runs` records non-zero `usageTotals.cachedInputTokens` across turns and that `AdminAgentSupervisorPage` renders cache hit % accurately without regressions.

---

## 3. Explicit vs Implicit Context Caching Evaluation

| Mechanism                                                              | Cost Structure                                                                                   | Minimum Prefix Threshold                                       | Operational Overhead                                                                                                             | Recommendation for Nido                                                                                                                                                                                                                                                                                                         |
| ---------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------ | -------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Implicit Context Caching** (automatic prefix matching on Gemini API) | **Free** — zero storage/TTL fee; automatic 90% cached-input discount on supported Gemini 2.5 / 3.6 / 3.8 models | ~1,024–2,048 tokens (Flash tiers)                              | Zero lifecycle management; requires byte-identical static prefixes at top of prompt (`systemInstruction` / static prompt prefix) | **Adopt now (Implemented).** Ideal for Firenze's multi-turn ADK weekly runs (~2,300+ static prefix tokens) and bursty Venezia poster uploads without paying idle cache-storage fees.                                                                                                                                            |
| **Explicit Context Caching** (`cachedContents.create` with TTL)        | Per-token hourly storage fee + cached-input token fee                                            | Larger static corpora (typically >= 32k tokens for strong ROI) | Requires cache creation, TTL refresh/invalidation on prompt edits, and fallback handling on expiry                               | **Defer.** At Nido's current weekly newsletter + periodic flyer ingestion cadence, idle hourly storage fees outweigh savings. Re-evaluate only when sustained volume exceeds **~100 requests/hour sharing a >= 32k-token invariant static corpus** (e.g., full regional venue/artist knowledge graph pre-loaded on every turn). |

---

## 4. Memory Hydration Budget & Governance

Unbounded prompt hydration degrades latency, inflates input token spend, and breaks implicit cache hits when stale or noisy records shift prompt boundaries. Nido enforces strict deterministic bounds at every memory boundary:

### 4.1 Enforced Code Constants

| Boundary                            | Constant & File                                                                                     | Enforced Limit                                                                | Behavior on Overflow                                                                                                                                                                                                                       |
| ----------------------------------- | --------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| **Venue Scout & Co-Bill Hydration** | `MEMORY_HYDRATION_BUDGET` (`src/newsletter/venue-scout-co-bill-cache.service.ts`)                   | `maxCoBillSpotlights: 5`, `maxEnrichedEntries: 20`, `maxTotalChars: 4_000`    | Scopes concerts strictly to active `[windowStart, windowEnd]`, deduplicates spotlighted co-bills from secondary list, sorts deterministically, and truncates cleanly at line boundaries with `... (truncated to memory hydration budget)`. |
| **ADK Catalog Tool Output**         | `MAX_TOOL_CONCERT_DESCRIPTION_CHARS` (`src/newsletter/agent/tools/fetch-approved-concerts.tool.ts`) | `280` chars per concert `description` / distinct `rawText`                    | Collapses whitespace, preserves primary non-social ticket/event URL even when long copy is trimmed, omits empty `description`, and omits empty or redundant `rawText`.                                                                     |
| **Concert Sync Event Redaction**    | `GeminiConcertExtractorService` (`src/concert-sync/services/gemini-concert-extractor.service.ts`)   | `CONCERT_SYNC_MAX_DESCRIPTION_LENGTH` (default `1,200`, bounded `200–10,000`) | Redacts emails/URLs/phones before prompt serialization and trims descriptions deterministically.                                                                                                                                           |

### 4.2 Structured `AgentMemory` Scope Governance

Durable long-term memory in PostgreSQL (`agent_memories`) must remain structured, concise, and explicitly scoped:

- **`GLOBAL`:** Stable editorial rules, canonical genre lists, and approved venue/artist identity facts shared across runs.
- **`OPERATOR`:** Explicit human steering directives (e.g., admin feedback recorded via `POST /api/agents/:agentKey/steer`) bounded to short actionable rules.
- **`VENUE`:** Canonical venue attributes (timezone, address normalization, verified ticketing domain) hydrated only when the venue appears in the active workflow window.
- **Prohibited Pattern:** Never dump raw multi-turn chat transcripts, unredacted tool responses, or cross-window historical schedules into prompts or `agent_memories`. Session continuity belongs in `TypeOrmSessionService` with bounded tool outputs, while durable preferences belong in structured key-value `AgentMemory` records.
