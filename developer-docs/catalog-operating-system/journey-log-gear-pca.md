# 8-Week GEAR 2 & Google Cloud Architect Journey Log

Historical entries below retain the names and responsibilities used when they
were written. For current roles, see [Frankfurt](frankfurt-mission-orchestrator.md)
for mission coordination and [Innsbruck](innsbruck-integration-specialist.md)
for integration contracts.

> **Mission:** Master the Google Agent Development Kit (ADK), achieve the **Google Cloud Professional Cloud Architect (PCA)** & **GEAR 2 Skill Badge**, and build an enterprise multi-agent catalog operating system for **Nido / EZ Vibes**.
>
> **Format:** "Learn by Building in Public." Each entry captures the technical breakthrough, the code shipped, real-world failure boundaries, and a ready-to-publish content snippet.

---

## ⚡ Active Sprint: The 7-Day / 7-Hour Sprint Plan (1 Hour / Day)

```mermaid
flowchart LR
    D1["Day 1: Challenge Lab 1"] --> D2["Day 2: Merge #108 & Tools"]
    D2 --> D3["Day 3: Newsletter Slice 1"]
    D3 --> D4["Day 4: Session State"]
    D4 --> D5["Day 5: Memory Integration"]
    D5 --> D6["Day 6: MCP Fundamentals"]
    D6 --> D7["Day 7: Week 1 Broadcast"]
```

| Day       | Focus Hour | Objective & Core Deliverable                                                                                                                                            | Production Target (`nido-api`)                 | Status                         |
| :-------- | :--------- | :---------------------------------------------------------------------------------------------------------------------------------------------------------------------- | :--------------------------------------------- | :----------------------------- |
| **Day 1** | **Hour 1** | **Crush Challenge Lab 1:** Complete _"Engineer AI Agents with ADK: Challenge Lab"_ with 100% on automated grader                                                        | Venue Scout spike verified locally             | 🟡 **Next Up**                 |
| **Day 2** | **Hour 2** | **Lock In PR #108 & Tool Calling Theory:** Merge PR #108 into `main`; complete Course 2 tool definitions module                                                         | Close Issue #107 on GitHub                     | ⚪ Queued                      |
| **Day 3** | **Hour 3** | **Ship Firenze Tool Foundation (Issue #102):** approved catalog, PostgreSQL co-bill discovery, URL verification, and confirmation-gated Beehiiv draft tools implemented | `src/newsletter/agent/`                        | 🟢 Implemented; review pending |
| **Day 4** | **Hour 4** | **Master Session State & Memory:** Complete Course 3 ADK Session Services module                                                                                        | Design session schema for concert discovery    | ⚪ Queued                      |
| **Day 5** | **Hour 5** | **Wire Session Memory into Venue Scout:** Upgrade Venue Scout to multi-turn conversational session                                                                      | Multi-turn dialog in `test-adk-venue-scout.ts` | ⚪ Queued                      |
| **Day 6** | **Hour 6** | **Model Context Protocol (MCP) Crash Course:** Complete Course 4 module on MCP tool discovery                                                                           | Test ADK connection to local MCP server        | ⚪ Queued                      |
| **Day 7** | **Hour 7** | **Week 1 Recap & Public Broadcast:** Run `npm run agent:gate` benchmarks; publish 7-day DevLog update                                                                   | Update Journey Log & Post on LinkedIn          | ⚪ Queued                      |

---

## 🗺️ The 8-Week Master Curriculum

```mermaid
flowchart LR
    W1["Wk 1-2: Foundations\nADK Setup & Core IAM"] --> W2["Wk 3-4: Data & Ingestion\nCloud Run, SQL & Multimodal"]
    W2 --> W3["Wk 5-6: Advanced Agentic\nGraphs, Session Memory & Eval"]
    W3 --> W4["Wk 7: MCP & Multi-Agent\nProtocols & Jules Fleets"]
    W4 --> W5["Wk 8: Capstone & Certs\nPCA Exam & Production Launch"]
```

| Week       | Focus Area                                              | Certification / Theory Milestone                                              | Hands-On Production Milestone (`nido-api`)                                                         |
| :--------- | :------------------------------------------------------ | :---------------------------------------------------------------------------- | :------------------------------------------------------------------------------------------------- |
| **Week 1** | **Agent Identity & Core Runtime**                       | GEAR 2: Course 1 & 2 (ADK Environment, Core 4 Parameters, `root_agent`)       | ADK local web sandbox; Venue Scout spike ([PR #108](https://github.com/ezvibes/nido-api/pull/108)) |
| **Week 2** | **Tooling & Data Contracts**                            | ADK FunctionTools, Zod schemas, Type safety in LLM function calling           | Newsletter Agent Slice 1 (Issue #102: 4 Core ADK Tools)                                            |
| **Week 3** | **Multimodal Ingestion & Vision**                       | Multimodal Gemini inference, structured schema extraction, GCP Storage        | Flyer Ingestion v2: metadata hints, OCR parsing, candidate staging                                 |
| **Week 4** | **Cloud Architecture, Security & Multimodal Ingestion** | PCA: Cloud Run v2, Direct VPC Egress, Cloud SQL Private IP, Workload Identity | PR #145: Zero public DB IP; NIDO-001: End-to-end poster ingestion pipeline                         |
| **Week 5** | **Session State & Persistent Memory**                   | ADK Session Services (Memory $\rightarrow$ Cloud SQL / Redis state store)     | Multi-turn conversational venue discovery & curation session memory                                |
| **Week 6** | **Graph Workflows & Quality Gates**                     | Directed Acyclic Graphs (DAGs), deterministic gates + LLM-as-a-judge          | Agent Development Testing Harness & Brand Voice Benchmark (Issue #106)                             |
| **Week 7** | **Model Context Protocol (MCP)**                        | MCP Server setup, tool sharing across agents and IDEs                         | Exposing Nido Catalog as an internal MCP server for Jules & Claude                                 |
| **Week 8** | **Certification Sprint & Capstone**                     | Google Cloud PCA Exam + GEAR Level 2 Skill Badge completion                   | End-to-end Autonomous Newsletter Curation v2 live in production                                    |

---

## 📋 Daily Log Template (The 4-B Formula)

Copy this template for every training session:

```markdown
### 🗓️ [Date] | Week [X], Day [Y]: [Topic Title]

- **1. Breakthrough (The Concept):**
  - [What is the core theory or mental model learned today?]
- **2. Build (The Code):**
  - [What files, tools, ADRs, or PRs were committed?]
- **3. Boundary / Bug (The Real-World Lesson):**
  - [What broke? What deprecation, error, or constraint was uncovered and solved?]
- **4. Broadcast (Content Hook for LinkedIn / X):**
  > "[1-2 punchy sentences summarizing today's takeaway for the community]"
```

---

## 📖 Session Logs

### 🗓️ 2026-12-29 | Issue #288 (OPS-7.1): OCR & Review Data-Integrity Remediation (PR #290)

- **1. Breakthrough (The Concept):**
  - Enforced strict three-state mutation semantics (`undefined` = preserve, `null` = intentional clear, valid `http(s)://` = replace), strict separation of private admin review `notes` from public `concert.description`, explicit reviewer confirmation before overwriting curated concert ticket URLs on duplicate merge, and strict `America/New_York` Eastern Time validation across all publication and legacy approval paths.
- **2. Build (The Code):**
  - Hardened `PublishCandidateDto`, `ReviewConcertUploadDto`, `IngestionPublicationService`, `IngestionService`, `AdminIngestionUploadsPage.vue`, and `useApi.ts` with ticket URL conflict surfacing + confirmation guard, validated fallback URLs, removal of fabricated `'19:00'` / `'Live Music'` defaults, DST spring-forward gap rejection, and 10 end-to-end regression scenarios across Jest and Vitest (verified under `TZ=America/Los_Angeles` and `TZ=UTC`).
- **3. Boundary / Bug (The Real-World Lesson):**
  - Untouched prefilled OCR fields must never silently overwrite curated canonical concert records during duplicate merges, browser-local `new Date()` fallbacks corrupt non-Eastern reviewers' timestamps on DST gaps, and private review notes must never leak into public concert descriptions. Separately, Prod OCR worker stall root cause (`ENABLE_WORKER_PIPELINE=false` / `INGESTION_ASYNC_DISPATCH_ENABLED=false`) remains an isolated infra config toggle outside this code PR.
- **4. Broadcast (Content Hook for LinkedIn / X):**
  > "Hardened Nido's human-in-the-loop concert OCR publishing pipeline against silent curated-URL overwrites, private-note leaks, fabricated defaults, and DST timezone bugs — verified across EST/EDT and non-Eastern browser timezones."

### 🗓️ 2026-12-24 | Issue #245 (OPS-6): Sunday OIDC Scheduler Trigger, Private GCS Artifact Storage & Narrow Terraform Plan Guard

- **1. Breakthrough (The Concept):**
  - Moving a scheduled AI workflow from manual/static-secret triggers to production-grade Cloud Scheduler OIDC requires three coupled guardrails: a thin `202 Accepted` async trigger adapter that fails fast if Cloud Tasks dispatch is misconfigured and delegates deduplication to `agent_runs.idempotency_key`, a private bucket-scoped GCS artifact store (`uniform_bucket_level_access`, `public_access_prevention = "enforced"`, 90-day lifecycle, `roles/storage.objectUser`), and a paused-by-default Terraform scheduler resource protected by a narrow attribute-level CI plan guard.
- **2. Build (The Code):**
  - Added `POST /api/newsletter/editions/sunday-pack/trigger` (`@UseGuards(SchedulerOrAdminGuard)`, `202 Accepted`) in `NewsletterController`, exported `WorkflowTasksDispatcherService` from `AgentModule`, and verified OIDC rejection cases (missing, expired, wrong-audience, unauthorized SA) + Firebase Admin fallback + DI wiring in unit specs.
  - Added `google_storage_bucket.ops_artifacts`, bucket-scoped `roles/storage.objectUser` IAM bindings, `google_project_service.cloudscheduler`, and paused-by-default `google_cloud_scheduler_job.sunday_catalog_intelligence` (`0 7 * * 0` `America/New_York`, OIDC) in `terraform/`, wired `dev.env` (enabled + paused) vs `prod.env` (disabled), and extended `render-terraform-vars.mjs` + `validate-terraform-plan.mjs` with strict attribute-level plan guards.
  - Authored the 4-stage rollout, legacy secret inventory, GCS SHA-256 verification, and instant rollback runbook in `developer-docs/catalog-operating-system/ops-6-sunday-scheduler-and-artifacts-runbook.md`.
- **3. Boundary / Bug (The Real-World Lesson):**
  - Never allow a new Cloud Scheduler job to auto-arm on its first Terraform apply or widen a CI plan guard into a blanket bypass; keeping `sunday_scheduler_paused = true` and validating exact bucket/IAM/OIDC attributes in `validate-terraform-plan.mjs` prevents accidental public storage, broad IAM, or overlapping legacy/Sunday triggers.
- **4. Broadcast (Content Hook for LinkedIn / X):**
  > "Autonomous AI schedules should never auto-arm on deploy. In Nido OPS-6, we shipped an idempotent 202 OIDC trigger adapter, private 90-day GCS artifact storage with bucket-scoped IAM, and a paused-by-default Terraform scheduler guarded by attribute-level CI plan checks. 🛡️ #GoogleCloud #Terraform #AIagents"

### 🗓️ 2026-12-22 | PR #276 Hardening (OPS-5 / #244): Beehiiv API v2 Compliance, Static-First Prefix Preservation & Fail-Closed Edit Guards

- **1. Breakthrough (The Concept):**
  - Hardening an autonomous Sunday editorial workflow requires defense in depth across five boundaries simultaneously: strict external API schema compliance (`body_content` XOR `blocks`, exact `email_subject_line`/`email_preview_text` keys), byte-for-byte static prompt prefixes for Gemini implicit caching, apples-to-apples remote content baselines (`stagedRemoteContentHash` + server `updated_at`) that fail closed when baselines are missing, inner step timeouts + read-only `dryRun` isolation, and NY-timezone/auth-race guards in the admin UI.
- **2. Build (The Code):**
  - Merged `origin/main` (PR #277 caching telemetry + static-first prompts) cleanly into `pr-276-hardening`, preserving 100% of PR #277's `cachedInputTokens` / `cacheHitPercent` UI & backend telemetry alongside OPS-5.
  - Hardened `BeehiivService` (`body_content` without `blocks` on HTML drafts, `email_subject_line`/`email_preview_text`, `encodeURIComponent` on all URL segments, ISO-8601 + numeric `updated_at` parsing, duplicate `[SUNDAY DRAFT]` recovery, readback remote baseline, fail-closed external edit guard), `NewsletterService` (static-first 3-part prompt layout with zero double-injection, `excludeWindowKey` on prior-week rundown, `suppressNestedRunPersistence` + `usageTotals` return, tool-level omission of `stageBeehiivDraft` when `autoPushToBeehiiv !== true`), `SundayCatalogIntelligenceWorkflowService` (inner 150s timeout, zero-concert & hard-lint gates, read-only `dryRun`, immediate `beehiivPostId` persistence, PG `23505` race recovery, approval run re-linking & superseding, deterministic-only Step 7a source sync), `OpsArtifactStore` (path-segment validation + circular/`undefined` safety), `EditorialPreferencesService` (prototype safety, non-strict legacy reads, prompt char budget & 52-week pruning), `newsletter-draft-compiler.util.ts` (`**_The Vibe:_**`, `w/`/`with` URL-safe detection, multi-sentence Vibe check, bold ALL CAPS dates, H2 sections), and `AdminWeeklyPicksPage.vue` / `AdminAgentSupervisorPage.vue` (cold-load auth watch, comma-safe regions, NY-timezone Tuesday anchor, `fallback_pack_only` warning + 1-click retry).
- **3. Boundary / Bug (The Real-World Lesson):**
  - Comparing Nido's raw HTML fragment hash against Beehiiv's template-wrapped `content.free.web` would always diverge on the next Monday refresh; capturing Beehiiv's own remote `content.free.web` hash and server `updated_at` after `POST`/`PATCH` makes external edit detection apples-to-apples and fail-closed.
- **4. Broadcast (Content Hook for LinkedIn / X):**
  > "Shipping an AI editorial workflow is half the job; hardening the failure boundaries is the other half. We merged Gemini prompt caching telemetry with OPS-5, fixed Beehiiv API v2 payload compliance, and made our Monday Delta Refresh edit guard fail-closed on apples-to-apples remote baselines. 🛡️ #GoogleCloud #ADK #AIagents"

### 🗓️ 2026-12-22 | Issue #275: Prompt Caching Telemetry (`cachedContentTokenCount`), Static-First Prefixes & Bounded Memory Hydration

- **1. Breakthrough (The Concept):**
  - Implicit Gemini prompt caching yields up to a 90% discount on cached input reads on Gemini 2.5 / 3.6 / 3.8 with zero storage overhead, **only** when static instructions, rubrics, and rosters sit at the top of the prompt as a byte-for-byte invariant prefix while per-run dates, hints, and hydrated catalog memory sit strictly at the bottom.
- **2. Build (The Code):**
  - Extended `AgentUsageTotalsSchema` and `gemini-usage.util.ts` with optional backwards-compatible `cachedInputTokens`, an explicit model-and-provider pricing registry (`gemini-3.6-flash`/`gemini-3.8-flash` `$0.75/$0.075/$3.75` through Dec 31, 2026 and `$1.50/$0.15/$7.50` starting Jan 1, 2027; `gemini-2.5-flash`, `gemini-2.5-flash-lite`, tiered `gemini-2.5-pro`; `'unavailable'` for unmapped models/providers), multi-turn merging, and `computeCacheHitPercent`.
  - Restructured Firenze (`NewsletterService.buildPrompt` + `.gemini/prompts/weekly_top_picks.md`) and Venezia (`POSTER_EXTRACTION_SYSTEM_INSTRUCTION` via `config.systemInstruction`) for invariant static prefixes, compacted `fetchApprovedConcerts` tool outputs (`280`-char ceiling preserving ticket URLs), and enforced `MEMORY_HYDRATION_BUDGET` (`maxCoBillSpotlights: 5`, `maxEnrichedEntries: 20`, `maxTotalChars: 4_000`) with America/New_York date-window scoping.
  - Wired durable `agent_runs` rehydration into `AgentSupervisorService` (so cached tokens and cost survive Cloud Run restarts and multi-replica routing), surfaced `cachedInputTokens` and cache hit % across `AdminAgentSupervisorPage.vue`, and published `gemini-neon-caching-benchmark-and-memory-budget.md`.
- **3. Boundary / Bug (The Real-World Lesson):**
  - Injecting `[Date Range]` inline inside `.gemini/prompts/weekly_top_picks.md` and duplicating `venueScoutContext` previously invalidated implicit prefix caching on every run, and fuzzy substring model pricing risked over/under-estimating costs; explicit model/provider pricing and durable `agent_runs` rehydration keep telemetry honest across restarts and pricing transitions.
- **4. Broadcast (Content Hook for LinkedIn / X):**
  > "Prompt caching is an architecture habit, not a toggle. By moving static rubrics and rosters to an invariant top prefix, compacting ADK tool payloads, and rehydrating durable `cachedContentTokenCount` metrics in our Agent Control Center, Nido unlocks Gemini's 90% cached-read discount with zero schema migrations. 🚀 #GoogleCloud #Gemini #ADK #AIagents"

### 🗓️ 2026-12-12 | Week 45: Autonomous RDU Builder Execution: Issue #242

- **1. Breakthrough (The Concept):**
  - Dedicated RDU developer agent handling hands-on engineering, QA, and PR generation.
- **2. Build (The Code):**
  - Implemented autonomous engineering resolution for Issue #242 ("NIDO-OPS-001.3 (OPS-3) — Catalog source registry, strict 100% proposal queue & batch approval").
- **3. Boundary / Bug (The Real-World Lesson):**
  - Enforced non-zero diff validation and hygiene check passing before PR dispatch.
- **4. Broadcast (Content Hook for LinkedIn / X):**
  > "Empowered Nido with RDU, our native Research Triangle software engineering agent! #AIagents #GoogleCloud #ADK"

### 🗓️ 2026-12-11 | Week 45: Autonomous RDU Builder Execution: Issue #242

- **1. Breakthrough (The Concept):**
  - Dedicated RDU developer agent handling hands-on engineering, QA, and PR generation.
- **2. Build (The Code):**
  - Implemented autonomous engineering resolution for Issue #242 ("NIDO-OPS-001.3 (OPS-3) — Catalog source registry, strict 100% proposal queue & batch approval").
- **3. Boundary / Bug (The Real-World Lesson):**
  - Enforced non-zero diff validation and hygiene check passing before PR dispatch.
- **4. Broadcast (Content Hook for LinkedIn / X):**
  > "Empowered Nido with RDU, our native Research Triangle software engineering agent! #AIagents #GoogleCloud #ADK"

### 🗓️ 2026-12-10 | Week 45: Autonomous RDU Builder Execution: Issue #254

- **1. Breakthrough (The Concept):**
  - Dedicated RDU developer agent handling hands-on engineering, QA, and PR generation.
- **2. Build (The Code):**
  - Implemented autonomous engineering resolution for Issue #254 ("OPS-3: offline feed-to-proposal slice").
- **3. Boundary / Bug (The Real-World Lesson):**
  - Enforced non-zero diff validation and hygiene check passing before PR dispatch.
- **4. Broadcast (Content Hook for LinkedIn / X):**
  > "Empowered Nido with RDU, our native Research Triangle software engineering agent! #AIagents #GoogleCloud #ADK"

### 🗓️ 2026-11-06 | Week 45: Autonomous RDU Builder Execution: Issue #62

- **1. Breakthrough (The Concept):**
  - Dedicated RDU developer agent handling hands-on engineering, QA, and PR generation.
- **2. Build (The Code):**
  - Implemented autonomous engineering resolution for Issue #62 ("OCR: Deploy Cloud Tasks dispatcher and private scale-to-zero extraction worker").
- **3. Boundary / Bug (The Real-World Lesson):**
  - Enforced non-zero diff validation and hygiene check passing before PR dispatch.
- **4. Broadcast (Content Hook for LinkedIn / X):**
  > "Empowered Nido with RDU, our native Research Triangle software engineering agent! #AIagents #GoogleCloud #ADK"

### 🗓️ 2026-11-05 | Week 45: Autonomous Frankfurt Mission Execution: Issue #158

- **1. Breakthrough (The Concept):**
  - Replacing external black-box coding bots with first-party TypeScript ADK mission runners enforcing closed-loop verification before PR creation.
- **2. Build (The Code):**
  - Implemented autonomous mission runner for Issue #158 ("perf(agents): accelerate agent inner loop with incremental test selection and self-healing hygiene").
- **3. Boundary / Bug (The Real-World Lesson):**
  - Enforced non-zero diff validation and hygiene check passing before PR dispatch.
- **4. Broadcast (Content Hook for LinkedIn / X):**
  > "Transitioned Nido overnight builds from external bots to native Frankfurt orchestrator with deterministic GEAR verification! #AIagents #GoogleCloud #ADK"

### 🗓️ 2026-11-05 | Week 45: Autonomous RDU Builder Execution: Issue #184

- **1. Breakthrough (The Concept):**
  - Dedicated RDU developer agent handling hands-on engineering, QA, and PR generation.
- **2. Build (The Code):**
  - Implemented autonomous engineering resolution for Issue #184 ("feat(venues): Venue modernization, canonical audit CLI, schema migration, and Munchen scout integration").
- **3. Boundary / Bug (The Real-World Lesson):**
  - Enforced non-zero diff validation and hygiene check passing before PR dispatch.
- **4. Broadcast (Content Hook for LinkedIn / X):**
  > "Empowered Nido with RDU, our native Research Triangle software engineering agent! #AIagents #GoogleCloud #ADK"

### 🗓️ 2026-11-05 | Week 45: Autonomous RDU Builder Execution: Issue #161

- **1. Breakthrough (The Concept):**
  - Dedicated RDU developer agent handling hands-on engineering, QA, and PR generation.
- **2. Build (The Code):**
  - Implemented autonomous engineering resolution for Issue #161 ("feat(contracts): Centralized schema registry and type-safe contract matrix").
- **3. Boundary / Bug (The Real-World Lesson):**
  - Enforced non-zero diff validation and hygiene check passing before PR dispatch.
- **4. Broadcast (Content Hook for LinkedIn / X):**
  > "Empowered Nido with RDU, our native Research Triangle software engineering agent! #AIagents #GoogleCloud #ADK"

### 🗓️ 2026-11-04 | Week 5: Autonomous Frankfurt Mission Execution: Issue #176

- **1. Breakthrough (The Concept):**
  - Replacing external black-box coding bots with first-party TypeScript ADK mission runners enforcing closed-loop verification before PR creation.
- **2. Build (The Code):**
  - Implemented autonomous mission runner for Issue #176 ("feat(agents): Transition autonomous overnight builds from Jules to native Frankfurt Mission Runner and GEAR Flywheel").
- **3. Boundary / Bug (The Real-World Lesson):**
  - Enforced non-zero diff validation and hygiene check passing before PR dispatch.
- **4. Broadcast (Content Hook for LinkedIn / X):**
  > "Transitioned Nido overnight builds from external bots to native Frankfurt orchestrator with deterministic GEAR verification! #AIagents #GoogleCloud #ADK"

### November 3, 2026 | Week 5: Transitioning Overnight Builds from Jules to Native Frankfurt Mission Runner & Closed-Loop GEAR Flywheel (#176)

- **1. Breakthrough (The Concept):**
  - **First-Party Control Beats Third-Party Black Boxes:** With Google Labs Jules sunsetting by year-end, relying on external async coding bots introduces platform risk, unobservable execution failures, and empty `--allow-empty` commits. By packaging **Frankfurt** (our Lead Mission Coordinator) as a native TypeScript `@google/adk` ReAct runner, we own the full execution lifecycle directly in-process.
  - **Closed-Loop Self-Correction in Agentic Coding:** Rather than failing a build or opening a broken PR, the mission runner captures compiler errors and test failures (`check-hygiene.mjs`, Jest, Vitest), feeds the stderr directly back into Frankfurt's prompt context, and allows the model to self-heal up to bounded retry limits.
  - **Non-Zero Diff Enforcement:** Prohibits automated empty PRs: `git diff --stat` must show real code modifications before branch dispatch is allowed.
  - **Integrated Staff Architect Review Gate:** Automatically embeds the GEAR Level 2 rubric (3 Technical Optimizations + 1 Boundary Concern) alongside raw verification evidence into every generated PR description.

- **2. Build (The Code, Tools & Workflows):**
  - **Frankfurt Mission Runner (`src/scripts/run-frankfurt-mission.ts`):** Created native CLI and programmatic runner with 5 bounded tools (`readFile`, `writeFile`, `editFile`, `listFiles`, `runVerificationGate`). Added `npm run mission:frankfurt` to `package.json`.
  - **Dual Execution Triggers:** Built both local/overnight CLI execution (`npm run mission:frankfurt -- --issue <number>`) and Cloud CI trigger (`.github/workflows/frankfurt-mission.yml` listening for `agent:frankfurt` labels).
  - **GitHub Protocol:** Created `agent:frankfurt` label on GitHub, added `.github/ISSUE_TEMPLATE/frankfurt_mission.md`, and retired the legacy `jules` label workflow across canonical docs.
  - **Living Documentation Hook:** Automated Bologna session logging directly into `journey-log-gear-pca.md`.
  - **Unit Test Coverage:** Added `src/scripts/run-frankfurt-mission.spec.ts` covering CLI option parsing, rubric formatting, non-zero diff validation, and path traversal protection (9/9 tests passing).

- **3. Boundary / Bug (The Real-World Lesson):**
  - **Private Method Accessibility in TypeScript Testing:** Testing ADK `FunctionTool` execution directly in Jest revealed that `FunctionTool.execute` is private in `@google/adk`. Casting `(tool as any).execute` allows isolated unit testing of tool business logic without running a full LLM invocation.
  - **Dual Trigger Idempotency:** When both local CLI and GitHub Actions workflows target the same issue, branch naming (`feat/frankfurt-issue-<number>-<slug>`) and concurrency grouping prevent overlapping git conflicts.

- **4. Broadcast (Content Hook for LinkedIn / X):**
  > "Google is sunsetting Jules, so we did what any engineering team should do: we built our own. We just shipped Nido's native Frankfurt Mission Runner on Google ADK—running autonomous overnight feature builds with a closed-loop self-correction test loop, zero-empty-diff enforcement, and automated Staff Architect review rubrics. Models code; deterministic gates govern. #AIagents #GoogleCloud #ADK #TypeScript #SoftwareArchitecture #BuildInPublic"

### October 27–28, 2026 | Week 4: Closing the Loop on Multimodal Poster Ingestion (`NIDO-001`), Cross-Slice Agent Verification & Live Cloud Run Telemetry

- **1. Breakthrough (The Concept):**
  - **A Merged PR Is Not a Completed Mission:** When multiple async coding slices (Slice 1 database state, Slice 2 OCR extraction, Slice 3 Admin UI) are built in parallel, each slice can pass its isolated unit tests while failing at the seams. True completion requires **Innsbruck** (cross-slice contract auditing) + **Frankfurt** (live end-to-end production verification on real uploaded assets).
  - **Fail-Closed Extraction vs. Silent Mock Fallbacks:** Silent fallbacks to mock data (`if (!fs.existsSync(gsUri)) return mockExtract()`) make unit tests pass while masking real cloud integration bugs (like GCS buffer downloads and retired model IDs). Production adapters must fail closed when live credentials are configured so real errors surface immediately.
  - **Bounded Thinking Budgets for Multimodal Vision:** Gemini Flash models with `thinkingConfig: { thinkingBudget: 256 }` deliver high-accuracy structured JSON extraction on real event posters (including `.avif` graphics) in **~2.3 seconds** at **~1,250 total tokens (~$0.0002/poster)**—preventing runaway thinking-token bills while beating the $0.01/poster budget ceiling by 50x.
  - **Deep Health Checks Must Validate Model Lifecycle, Not Just Key Presence:** Checking `Boolean(GEMINI_API_KEY)` in `/health/deep` is not enough when upstream model versions deprecate. Health checks and adapters must actively guard against retired model identifiers (`gemini-2.5-flash`) and auto-upgrade or fail visibly.

- **2. Build (The Code, PRs & Skills):**
  - Shipped **PR #163**, **PR #164**, and **PR #165** to production Cloud Run (`nido-api-00082-4k4`) and Firebase Hosting (`https://nido-api-9ed65.web.app`), expanding the automated gate (`npm run agent:gate`) to **42 API Jest suites (282 tests)** and **11 Client Vitest suites (57 tests)**.
  - Built and globally installed the **`nido-deploy`** operational skill and `.agents/skills/nido-deploy/scripts/check_gcp_health.sh` diagnostic tool across workspaces.
  - Verified the first live end-to-end `.avif` poster upload (`Fringe.avif` -> GCS -> `gemini-3.6-flash` vision extraction + uploader date-hint merge -> `Durham Fringe Festival` @ `Carolina Theatre` staged in PostgreSQL `ingestion_candidates`).
  - Scoped and dispatched **Issue #166** to **Jules** for post-walkthrough UI polish.

- **3. Boundary / Bug (The Real-World Lessons):**
  - **The Cross-Slice Seam Trap:** Discovered and fixed 12 cross-slice mismatches between Slice 2 and Slice 3 before and during rollout—including `provenance.bands` vs `performerLineup` key mismatches, relative `/ingestion/uploads/:id/image` URLs breaking across Firebase Hosting and Cloud Run origins, and `AdminIngestionUploadsPage.vue` needing to auto-create new Venues and Bands inside the `SELECT FOR UPDATE` publication transaction.
  - **The Retired Model 404 Trap:** Once real GCS buffer downloading replaced the silent mock fallback, `GeminiExtractionAdapter` hit a live `404 NOT_FOUND` because `gemini-2.5-flash` was hardcoded instead of reading `GEMINI_MODEL` from `ConfigService`. Fixed by wiring `ConfigService`, auto-upgrading retired model names, adding a runtime 404 retry fallback, and exposing `modelRetired` in `/health/deep`.
  - **The Tailwind-in-Vanilla-CSS Typo (`flex-col: column`):** Live browser testing immediately caught a subtle CSS bug (`flex-col: column` instead of `flex-direction: column`) and a 600ms mock-tuned polling loop that unit tests cannot see—proving why human-in-the-loop browser walkthroughs remain mandatory after every major slice.

- **4. Broadcast (Content Hook for LinkedIn / X):**
  > "Unit tests prove your slices work in isolation; production proves whether your slices actually talk to each other. This week we shipped Nido's end-to-end multimodal concert poster pipeline on Cloud Run, Cloud SQL, and Gemini Vision—extracting live event posters in 2.3s for $0.0002/poster while keeping human editors in control with 1-click publishing and duplicate resolution. #GoogleCloud #Gemini #AIagents #Terraform #VueJS #NestJS #BuildInPublic"

### October 22, 2026 | Week 4: Direct VPC Egress, Private IP Database Hardening & Ingestion State Machine

- **1. Breakthrough (The Concept):**
  - **Zero Public IP Database Architecture:** Severed Cloud SQL (`nido-postgres-dev`) from the public internet entirely (`authorized_networks = []`). Upgraded Cloud Run v2 services and Cloud Run Jobs from the Cloud SQL Proxy to **Google Cloud Direct VPC Egress** (`private-ranges-only`), routing all database queries over private RFC 1918 subnets (`10.142.0.0/20` in `us-east1`) without passing over the public web or incurring VPC Access Connector idle costs.
  - **The Live Venue Metaphor:** Formalized our serverless mental model in `developer-docs/architecture-and-serverless-runtime.md`: The Front Gate & Foyer (Cloud Run Edge Anycast routing/TLS), The Box Office (NestJS Gateway/Auth/Trace), The On-Demand Crew (Scale-to-zero Cloud Run Compute), The VIP Tunnel (Direct VPC Egress), and The Basement Vault (Private Cloud SQL).
  - **Durable Ingestion State Machine:** Designed an at-least-once, idempotent ingestion pipeline (`IngestionJob`, `IngestionCandidate`, `IngestionOutbox`) with leasing locks (`queued` $\rightarrow$ `leasing` $\rightarrow$ `processing` $\rightarrow$ `completed`/`failed`) and transactional outbox staging to prevent duplicate extractions across concurrent workers.
  - **OCR Cascade Strategy:** Benchmarked Google Cloud Vision vs. Gemini Flash OCR vs. local Tesseract (`adr-ocr-provider-cascade.md`) to establish an intelligent fallback and cost-optimization tier for poster parsing.

- **2. Build (The Code & PRs):**
  - **PR #145 (Direct VPC Egress & IaC Hardening):** Implemented dynamic `vpc_access` blocks in `terraform/main.tf`, added VPC configuration support to `.github/scripts/render-terraform-vars.mjs`, and hardened both `deploy-dev.yml` and `validate-deployment.yml` workflows.
  - **PR #149 (NIDO-001 Slice 1 - Durable Ingestion State):** Created TypeORM entities (`IngestionJob`, `IngestionCandidate`, `IngestionOutbox`), migration `1760000017000-UpdateIngestionPipeline.ts`, and `IngestionStateMachineService` with lease-timeout protection.
  - **PR #150 (NIDO-001 Slice 2 - Multi-Provider OCR Benchmark):** Built test runner and fixtures comparing Cloud Vision, Gemini Flash, and Tesseract with automated cost/accuracy reporting.

- **3. Boundary / Bug (The Real-World Lesson):**
  - **The TypeORM Reflection Metadata Trap:** The Cloud Run migration job crashed with:
    `DataTypeNotSupportedError: Data type "Object" in "IngestionJob.taskName" is not supported by "postgres" database`.
    In TypeScript with `emitDecoratorMetadata`, union types like `taskName: string | null` emit `design:type = Object` instead of `String`. Because `@Column({ name: 'task_name', nullable: true })` lacked an explicit column type, TypeORM defaulted to Postgres `Object` and crashed on startup. Resolved by explicitly specifying `@Column({ type: 'varchar', nullable: true })` across all nullable entity columns and registering entities in the central `DataSource` manifest.

- **4. Broadcast (Content Hook for LinkedIn / X):**
  > "Big security milestone on @EZVibes today: completely cut our Cloud SQL database off from the public internet! 🔒
  >
  > By pairing Google Cloud Run v2 with Direct VPC Egress, our NestJS containers and migration jobs now route directly to PostgreSQL via private RFC 1918 IP space. Zero public database ports exposed, zero VPC connector idle cost, and a guarded Terraform pipeline ensuring strict drift protection. Models reason; code enforces boundaries. #GoogleCloud #CloudArchitect #BuildInPublic #DevOps #Security"

### October 15, 2026 | Week 3: Autonomous ReAct Agents, Guarded Terraform IaC & Universal Tool Framework

- **1. Breakthrough (The Concept):**
  - **The ReAct Paradigm Shift:** Eliminated fragile 30,000-character "prompt-stuffing" (querying 150+ raw database rows and praying for valid HTML/dates). Shifted to Google's Agent Development Kit (ADK) `Runner` with Agent "Firenze", running an autonomous ReAct (Reason + Act) loop that dynamically decides which tools to invoke for data fetching, URL verification, and draft staging.
  - **Durable Multi-Turn Memory:** Transitioned from stateless prompts to `TypeOrmSessionService` backed by Cloud SQL PostgreSQL (`agent_sessions` table), enabling multi-turn editorial refinement without re-querying catalog state.
  - **Deterministic Code vs. Probabilistic LLMs:** Models are inherently probabilistic; runtime tools must be strictly deterministic. Offloaded date arithmetic and text normalization into dedicated code tools (`dateArithmeticTool`, `textFormatterTool`), eliminating date/day-of-week hallucinations.
  - **Guarded Single-Writer IaC:** Shifted from manual `gcloud run deploy` to Terraform 1.5+ with remote GCS state locking, immutable container digest pinning (`@sha256`), and a custom plan validator gate (`validate-terraform-plan.mjs`) ensuring zero silent infrastructure drift during deployments.

- **2. Build (The Code & PRs):**
  - **PR #125 & #126 (Beehiiv MCP Integration):** Built dual-transport driver (`BeehiivMcpService`) with remote Streamable HTTP, automated session lifecycle management, and deterministic offline mock fallback (`BEEHIIV_MOCK_STAGING=true`). Authored `beehiiv-mcp-playbook.md`.
  - **PR #124 & #128 (Guarded Cloud Run IaC):** Formalized Cloud Run v2 HCL module with deletion protection, strict regex variable bounds, and CI plan inspection gate.
  - **PR #129 (ADK ReAct Agent & Session Memory):** Replaced static newsletter generator with ADK `Runner`, Firenze editorial persona, and PostgreSQL `TypeOrmSessionService`.
  - **PR #134 & #135 (5-Layer Universal Tool Framework):** Standardized tool lifecycle (Fail-closed Zod validation $\rightarrow$ ADK `FunctionTool` wrapper $\rightarrow$ Frozen agent registries $\rightarrow$ Common utilities $\rightarrow$ NestJS structured logging).
  - **PR #137 (Structured GCP Logging & Distributed Cloud Trace):** Implemented zero-dependency `GcpStructuredLogger` extending `ConsoleLogger`, `TraceContextMiddleware` extracting `x-cloud-trace-context` via `AsyncLocalStorage`, and automatic Error Reporting grouping for Cloud Run.
  - **Quality Gates:** Expanded test suite to **35 test suites, 220 unit/contract tests (100% green)** and built a zero-token synthetic evaluation harness (`npm run test:newsletter:harness`).

- **3. Boundary / Bug (The Real-World Lesson):**
  - **Fail-Closed Model Boundary:** LLM tool arguments must always be treated as untrusted user input. Strict Zod schemas prevent prompt injection and bound query limits before database queries execute.
  - **Non-Negotiable Human-In-The-Loop Gate:** Agents must never hold direct broadcast/send authority. Firenze is hard-coded and contract-enforced to `status: "draft"`, preserving human editorial supremacy.
  - **Offline Evaluation Drives Velocity:** Mocking external providers and running local synthetic harnesses enabled merging 4+ PRs in one evening without incurring API costs or rate-limit friction.

- **4. Broadcast (Content Hook for LinkedIn / X):**
  > "Stop stuffing 30k characters into prompts and hoping your LLM gets dates right. We migrated Nido's newsletter from static text generation to an autonomous Google ADK ReAct agent with Cloud SQL persistent memory, guarded Terraform deployments, and a 5-layer deterministic tool framework. Models reason; code enforces boundaries. #GoogleCloud #AIagents #Terraform #ADK #SoftwareArchitecture #BuildInPublic"

### October 11, 2026 | Week 2: Model Context Protocol (MCP) in Production & Remote Streamable Transport

- **1. Breakthrough (The Concept):**
  - **SaaS API Paywalling vs. Protocol Arbitrage:** Beehiiv's REST API gates programmatic post creation (`POST /v2/publications/.../posts`) behind Enterprise-tier plans, returning `403/422` on standard accounts. However, their official hosted Model Context Protocol (MCP) endpoint (`https://mcp.beehiiv.com/mcp`) specifically permits connected AI agents to create and edit post drafts without an enterprise upgrade.
  - **Remote Streamable HTTP Transport:** Unlike desktop MCP tools executing local child processes via `stdio`, server-side agent runtimes connect via `@modelcontextprotocol/sdk` and Google ADK's `StreamableHTTPConnectionParams` over HTTP/SSE.
  - **Dual-Transport Fallback Architecture:** Tiered failover pattern: Primary (Remote Beehiiv MCP) $\rightarrow$ Secondary (REST BeehiivService) $\rightarrow$ Fallback (Deterministic In-Memory Staging via `BEEHIIV_MOCK_STAGING=true`) ensures CI/CD evaluation harnesses run deterministically with zero cost and zero network egress.
  - **Defensive Session Lifecycle Governance:** Programmatic MCP execution outside autonomous agent loops requires strict session cleanup (`mcpSessionManager.createSession()` $\rightarrow$ `try/finally` $\rightarrow$ `closeSession()`) to avoid socket leaks and hung sessions on Cloud Run.
  - **Human-In-The-Loop (HITL) Guardrails:** Declaratively enforced via Google ADK (`requireConfirmation: true`) and Zod contract validation enforcing strictly `status: "draft"` with zero registration of automated publishing, scheduling, or subscriber-sending tools.

- **2. Build (The Code & Configuration):**
  - Created GitHub Issue [#125](https://github.com/ezvibes/nido-api/issues/125): `feat(newsletter): Implement Beehiiv MCP Connector for Draft Staging in Firenze Agent`.
  - Configured Beehiiv remote MCP server (`https://mcp.beehiiv.com/mcp`) in Antigravity global configuration (`~/.gemini/config/mcp_config.json`).
  - Structured ADK `MCPToolset` session lifecycle integration pattern for Firenze's `stageBeehiivDraft` tool.
  - Queried and analyzed historical newsletter engagement and open metrics to inform Firenze's editorial tone and subject line generation.

- **3. Boundary / Bug (The Real-World Lesson):**
  - **Static API Keys vs. OAuth Delegation:** Remote SaaS MCP servers frequently enforce OAuth 2.0 user authorization rather than raw static API keys, requiring client-side session authentication.
  - **Stateful Socket Management:** Unlike stateless REST calls, streaming MCP sessions maintain persistent stream connections; unclosed sessions leak file descriptors and memory in containerized microservices.

- **4. Broadcast (Content Hook for LinkedIn / X):**
  > "Why pay an enterprise tier just to let an AI agent stage a draft? We connected Google's Agent Development Kit (ADK) directly to Beehiiv's Model Context Protocol (MCP) server over remote Streamable HTTP—keeping editorial humans in the loop while bypassing REST paywalls with open protocols. #ADK #ModelContextProtocol #AIagents #BuildInPublic #GEAR"

### October 9, 2026 | Week 2: Naming The Complete Agent Network

- **1. Breakthrough (The Concept):**
  - Nido now has five durable agent identities with distinct boundaries.
    Innsbruck coordinates, Venezia prepares ingestion candidates, Munchen scouts
    venues, Firenze supports newsletter editorial work, and Bologna teaches.
    TPS2 remains the newsletter program rather than competing with Firenze as a
    second agent.
- **2. Build (The Documentation):**
  - Added dedicated guides for Innsbruck and Venezia, updated the shared setup
    and context map, and clarified the implemented, partial, and proposed state
    of the newsletter, venue, ingestion, and documentation roles.
- **3. Boundary / Bug (The Real-World Lesson):**
  - A name creates clarity only when capability and authority remain explicit.
    Innsbruck is not a deployed runtime, Venezia's multimodal worker is still
    proposed, and human maintainers retain approval and publication authority.
- **4. Broadcast (Content Hook for LinkedIn / X):**
  > "Nido's agent network now follows the path of a European journey: Innsbruck
  > connects the work, Venezia assembles scattered poster evidence, Munchen
  > understands the venues, Firenze shapes the story, and Bologna makes the
  > system teachable. Distinct responsibilities, shared evidence, human control."

### October 7, 2026 | Week 2: A Connected Network Of City Agents

- **1. Breakthrough (The Concept):**
  - A useful multi-agent system does not need a large hierarchy. Nido now gives
    each city a distinct home and responsibility: Munchen investigates venues,
    Firenze supports editorial curation, and Bologna teaches the system. Shared
    catalog evidence and human approval connect them.
- **2. Build (The Code):**
  - Completed Firenze's four-tool foundation with PostgreSQL-backed catalog and
    co-bill retrieval, strict Zod boundaries, ticket URL verification, and
    confirmation-gated Beehiiv draft staging. Added durable plain-English guides
    for Firenze, Munchen, and Bologna.
- **3. Boundary / Bug (The Real-World Lesson):**
  - A memorable agent name must not obscure authority. Agent guides now separate
    implemented, proposed, and unverified behavior, and Bologna cannot turn
    documentation into proof or bypass maintainer review.
- **4. Broadcast (Content Hook for LinkedIn / X):**
  > "Nido's agent network now mirrors the European cities that shaped the idea:
  > Munchen scouts the places, Firenze helps tell the live-music story, and
  > Bologna teaches how the system works. Distinct roles, shared evidence, and
  > people still holding the final judgment."

### October 6, 2026 | Week 2: Bounded External Agent Tools

- **1. Breakthrough (The Concept):**
  - ADK tools stay maintainable when Zod validates model-facing contracts while
    NestJS owns database, network, provider, timeout, and security behavior.
- **2. Build (The Code):**
  - Registered SSRF-aware ticket URL verification and confirmation-gated,
    draft-only Beehiiv staging alongside approved PostgreSQL catalog retrieval.
- **3. Boundary / Bug (The Real-World Lesson):**
  - URL checking must revalidate redirects and distinguish policy blocks from
    broken links; an agent-facing draft tool needs both schema and runtime
    authority controls.
- **4. Broadcast (Content Hook for LinkedIn / X):**
  > "An AI tool is only as trustworthy as its boundary. Nido's newsletter agent
  > now verifies public ticket links safely and can stage a Beehiiv draft only
  > after human confirmation, while PostgreSQL remains the catalog authority."

### 🗓️ September 18, 2026 | Week 1, Day 1: Bootstrapping ADK & Agent Identity

- **1. Breakthrough (The Concept):**
  - Completed GEAR Level 1 and kicked off GEAR Level 2 ("Engineer AI Agents with ADK").
  - Mastered the core agent formula: $\text{Agent} = \text{Model} + \text{Tools} + \text{Orchestration}$.
  - Understood the **Golden Rule of Agent Parameters**:
    - `description`: Read by **other agents** to decide delegation (_"Should I route this task here?"_).
    - `instruction`: Read by **the agent itself** to guide persona and boundaries (_"How should I behave?"_).
  - Learned the `root_agent` runtime convention required by ADK CLI and Cloud Run entry points.
  - Explored **Telemetry**: How logs, metrics, and distributed traces monitor agent reasoning, and how the `name` parameter becomes the trace span identifier in OpenTelemetry and Google Cloud Trace.
  - Unlocked the **Four ADK Deployment Modes**: `adk web` (visual dev), `adk run` (terminal CLI), `adk api_server` (FastAPI REST service with `/docs` for Cloud Run), and **Programmatic Execution** (`Runner` + `SessionService` in code).
  - Discovered the clean **Vertex AI vs. AI Studio switch** (`GOOGLE_GENAI_USE_VERTEXAI="TRUE"`) for enterprise Google Cloud IAM & Application Default Credentials (ADC).

- **2. Build (The Code):**
  - Created local Python ADK workspace (`google-adk` v2.9.2 on Python 3.14) running `adk web` on `http://localhost:8000`.
  - Dispatched Issue #107 to Jules $\rightarrow$ Jules generated [PR #108](https://github.com/ezvibes/nido-api/pull/108) adding TypeScript `@google/adk` Venue Scout with 2 typed Zod tools.
  - Authored and committed [`gear-adk-agent-guide.md`](file:///Users/ezvibes/EZ/nido-api/developer-docs/catalog-operating-system/gear-adk-agent-guide.md) into public developer docs.
  - Designed formal ADRs for Newsletter Agent v2 ([`adr-newsletter-agent-v2.md`](file:///Users/ezvibes/EZ/nido-api/developer-docs/catalog-operating-system/adr-newsletter-agent-v2.md)) and Multimodal Ingestion v2 ([`adr-multimodal-agent-ingestion-v2.md`](file:///Users/ezvibes/EZ/nido-api/developer-docs/catalog-operating-system/adr-multimodal-agent-ingestion-v2.md)).

- **3. Boundary / Bug (The Real-World Lesson):**
  - Encountered `404 NOT_FOUND` with `gemini-2.5-flash` in AI Studio. Upgraded immediately to Google's recommended `gemini-3.6-flash`.
  - Proactively identified that Jules's PR #108 used `gemini-2.5-flash`, readying the upgrade patch before live execution.
  - Investigated Gemini Enterprise Workforce Identity: caught that standalone GCP projects require an Organization resource (Cloud Identity Free), charting the path to use Vertex AI Agent Builder in the interim.

- **4. Broadcast (Content Hook for LinkedIn / X):**
  > "Kicking off my 8-week journey to the Google Cloud Professional Cloud Architect cert and the GEAR 2 AI Agent skill badge!
  >
  > Day 1 takeaway: in Google's Agent Development Kit (ADK), `description` is written for OTHER agents to decide task routing, while `instruction` is written for the agent itself to enforce boundaries. Translating course lessons into production code for @EZVibes music catalog with async coding agents! 🚀 #GoogleCloud #AIagents #BuildInPublic #GEAR"

---

### 🗓️ OPS-5 (#244): Sunday Editorial Pack, Fault-Isolated `[SUNDAY DRAFT]` Beehiiv Upsert & Monday Delta Refresh

- **1. Breakthrough (The Concept):**
  - Decoupling deterministic catalog intelligence (`Step 7a`) from LLM prose & external draft staging (`Step 7b`) guarantees that Sunday morning editorial packs, SHA-256 artifacts, and human approval queues commit cleanly even if Gemini or Beehiiv experiences a transient outage.
  - Anchoring edition windows on DST-safe `America/New_York` `Tue T 00:00 ET .. Tue T+7d 23:59 ET` keys plus `T+8d..21d` horizon buckets eliminates timezone drift across spring-forward and fall-back transitions.
- **2. Build (The Code):**
  - Added DST-safe canonical window resolution (`src/newsletter/newsletter-window.util.ts`) and upgraded `WeeklyContentBriefService` with `windowKey`, `limit=30`, `T+8d..21d` horizon candidates, distribution audits, co-bill notes, and deterministic social concepts.
  - Added persistent `firenze.editorial_preferences` in `agent_memories` (`EditorialPreferencesService` + `GET`/`PUT /newsletter/editorial-preferences` + `/admin/weekly-picks` editor controls) and deterministic Prior-Week Context injection into `NewsletterService.buildPrompt()`.
  - Built `OpsArtifactStore` (GCS SHA-256 persistence when `OPS_ARTIFACTS_BUCKET` is set, structured DB fallback in dev/local), `BeehiivService.upsertSundayDraft` (`POST` once, `PATCH` thereafter, refuse `confirmed` posts, external edit guard with `forceOverwrite`), and registered `ops.sunday-catalog-intelligence@v1` with Monday Delta Refresh controls in `/admin/weekly-picks` and `/admin/agents`.
- **3. Boundary / Bug (The Real-World Lesson):**
  - Preserving backwards compatibility on `WeeklyContentBriefService` legacy `limit` clamping (`1..10` when `windowKey` is omitted vs `1..30` for canonical windows) and `BeehiivService.createDraftFromHtml` payload shape kept all existing unit tests and the offline newsletter harness green without silent regressions.
  - External edit detection (`updated_at` vs `draft_staged_at` + content hash comparison) prevents Monday Delta Refresh from silently clobbering manual edits Camille or Evan already made in Beehiiv.
- **4. Broadcast (Content Hook for LinkedIn / X):**
  > "Reliable AI workflows treat LLM prose as a fault-isolated leaf step, not the foundation. Nido's Sunday Editorial Pack now commits deterministic concert shortlists, SHA-256 artifacts, and approval items first—then upserts a single `[SUNDAY DRAFT]` in Beehiiv with an external-edit guard so human edits are never overwritten."

---

### 🔧 OPS-5 Live Hardening (#279): Clean Beehiiv Drafts, Snapshot-Hash Edit Baseline & Honest Agent Telemetry

- **1. Breakthrough (The Concept):**
  - External API contracts must be verified against live payloads, not assumed: Beehiiv's `GET /posts/{id}?expand[]=free_web_content` returns `created` and rendered `content.free.web` with **no `updated_at` field**, so safe idempotent updates require a canonical SHA-256 snapshot hash over rendered remote body HTML plus editable metadata (`title`, `subtitle`, `subject_line`, `preview_text`) captured via bounded readback.
  - Parent durable workflow runs (`agent_runs`) and nested `@google/adk` sessions (`agent_sessions`) must correlate into a single logical run record so token/cost telemetry is never double-counted and completed parent runs never leave child sessions appearing stuck in `running`.
- **2. Build (The Code):**
  - Removed the stale `DEFAULT_BEEHIIV_POST_TEMPLATE_ID` fallback from `BeehiivService.createDraftFromHtml` so `post_template_id` is sent only when explicitly provided or configured via `BEEHIIV_POST_TEMPLATE_ID`, and added `sanitizeNewsletterMarkdown` in `src/newsletter/newsletter-draft-compiler.util.ts` to strip conversational LLM preambles, `"HTML Snippet"` labels, and fenced wrappers before HTML compilation.
  - Added `BeehiivService.computeRemoteDraftSnapshotHash`, bounded `AbortSignal`-aware readback retries in `captureRemoteBaseline`, and snapshot-based `detectExternalBeehiivEdit` (retaining fail-closed semantics when rendered remote HTML is unavailable).
  - Propagated `sessionId` from `NewsletterService.generateNewsletter` into `SundayCatalogIntelligenceWorkflowService` Step 7b / `AgentRun`, unified correlated parent/session rendering in `AgentSupervisorService`, reconciled persisted `agent_approval_requests` into summary KPIs (`waitingForApproval`, `attentionCount`, `oldestApprovalAgeMinutes`), and wired explicit `DEPLOY_ENV` across `.github/deploy/environments/*`, Terraform var rendering, and deploy workflows.
- **3. Boundary / Bug (The Real-World Lesson):**
  - Live Beehiiv verification surfaced three subtle production defects invisible in idealized mocks: template content prepending stale April 2026 shows ahead of `body_content`, missing `updated_at` causing fail-closed false conflicts on unedited Monday refreshes, and `NODE_ENV=production` masking `dev` Cloud Run telemetry while parent+session pairs double-counted usage.
- **4. Broadcast (Content Hook for LinkedIn / X):**
  > "Live API verification beats assumptions every time: Beehiiv's draft API omits `updated_at` and prepends template blocks ahead of `body_content`. Switching Nido's edit guard to a canonical remote snapshot hash (rendered HTML + title/subject/preview) with bounded readback keeps human edits safe without false conflicts—and correlating parent workflow runs with nested ADK sessions keeps token/cost telemetry 100% honest."

---

### 🛡️ OPS-5 Stage 2 Hotfix (#279): Beehiiv `PATCH` Status Fix, Preamble Guard & Sparse-Window Anti-Hallucination

- **1. Breakthrough (The Concept):**
  - Sparse-window newsletters expose a classic LLM failure mode: when only 1 approved concert exists in the catalog, static taste profiles (`Priority Artist Radar` / `Priority Venue Roster`) can accidentally act as a hallucination seed unless paired with both an explicit dynamic ground-truth manifest and a deterministic post-generation grounding check.
- **2. Build (The Code):**
  - Removed `status: 'draft'` from `BeehiivService.updateDraft` `PATCH` payloads (`src/newsletter/beehiiv.service.ts`) so Beehiiv API v2 accepts draft updates without `422 Invalid status transition: only 'confirmed' is supported`, while preserving `status: 'draft'` on `POST` creation and `refused_confirmed` immutability.
  - Tightened `sanitizeNewsletterMarkdown` (`src/newsletter/newsletter-draft-compiler.util.ts`) to strip leading conversational LLM preamble lines even when followed by bullets, `**Quick Hits**`, `##`, or `###` (without an `# H1`), while preserving legitimate unheaded editorial openers.
  - Added two-layer sparse-window grounding: clarified in static `.gemini/prompts/weekly_top_picks.md` and `NewsletterService.buildPrompt()` (preserving the byte-for-byte static caching prefix) that priority rosters are ranking preferences only; injected a bounded `APPROVED CONCERT MANIFEST` into `### PER-RUN DYNAMIC CONTEXT`; and added deterministic `lintCatalogShowGrounding` (`allowedCatalogShows`) wired through `compileNewsletterDraft` and Step 7b so fabricated shows degrade cleanly to `fallback_pack_only` instead of staging to Beehiiv.
- **3. Boundary / Bug (The Real-World Lesson):**
  - Stage 2 live dev testing (`nido-api-00147-sxs`) caught three edge cases that mocked unit tests missed: Beehiiv `PATCH` rejecting `status: 'draft'`, preamble stripping short-circuiting when a bullet list preceded the first `##` heading, and Firenze padding a 1-show window (`2027-01-19`) with 5 fabricated priority-radar shows.
- **4. Broadcast (Content Hook for LinkedIn / X):**
  > "Prompt rules reduce hallucinations; deterministic post-generation grounding eliminates them from production. Nido's newsletter compiler now verifies every Top Picks schedule line against the approved concert manifest before Beehiiv ever sees a draft—blocking fabricated shows cleanly while keeping our static prompt prefix cache intact."

---

### Milestone: Production OPS-6 Config Enablement — Private Artifact Bucket & Paused Sunday OIDC Scheduler (#260, #245)

- **1. Breakthrough (The Idea):**
  - Mirror dev's proven OPS-6 infrastructure configuration into production (`nido-api`) with a hard `SUNDAY_SCHEDULER_PAUSED=true` safety latch so Terraform can provision the private GCS artifact bucket and OIDC Cloud Scheduler without prematurely arming Sunday runs before Stage 1 prod OIDC dry-run validation.
- **2. Build (The Code):**
  - Enabled OPS-6 variables in `.github/deploy/environments/prod.env` (`ENABLE_OPS_ARTIFACTS_BUCKET=true`, `OPS_ARTIFACTS_BUCKET=nido-api-ops-artifacts-prod`, `ENABLE_SUNDAY_SCHEDULER=true`, `SUNDAY_SCHEDULER_JOB_NAME=nido-sunday-catalog-intelligence`, `SUNDAY_SCHEDULER_PAUSED=true`, `SCHEDULER_INVOKER_SA=cloud-tasks-invoker@nido-api.iam.gserviceaccount.com`, `SCHEDULER_OIDC_AUDIENCE=https://nido-api-j6rae2qnpa-ue.a.run.app`) while keeping `RUN_MIGRATIONS=false` untouched.
  - Updated `.github/scripts/prod-env-terraform-config.test.mjs` and `.github/scripts/validate-terraform-plan.test.mjs` to verify rendered prod OPS-6 Terraform variables and confirm `validate-terraform-plan.mjs` accepts the exact prod OPS-6 plan while rejecting armed (`paused=false`) initial schedules, public buckets, broad IAM, and destructive deletions.
- **3. Boundary / Bug (The Real-World Lesson):**
  - Separating config enablement (`prod.env` + plan-guard unit tests) from live GCP IAM prerequisites (`roles/storage.admin`, `roles/cloudscheduler.admin`, `roles/iam.serviceAccountUser` on `cloud-tasks-invoker@nido-api.iam.gserviceaccount.com`) and the pending `nido-api-migrations` execution keeps production cutover auditable, reversible, and safe.
- **4. Broadcast (Content Hook for LinkedIn / X):**
  > "Production automation should deploy paused by default. Nido's OPS-6 production config enables a private 90-day GCS artifact bucket and an OIDC-authenticated Sunday Cloud Scheduler guarded by deterministic Terraform plan checks—ready to verify via dry-run before a single scheduled run ever fires."

---

### 🔍 P0 OCR & Review Data Integrity Audit + Fix (`fix/p0-ocr-review-data-integrity`)

- **1. Breakthrough (The Concept):**
  - Auditing an end-to-end multimodal ingestion pipeline (poster upload → Gemini OCR → `IngestionCandidate` provenance → review UI → duplicate resolution / legacy re-approval → `Concert` entity) revealed that every silent data-loss bug stemmed from a contract mismatch at a handoff boundary: reading a plain string field as a wrapped object (`ticketUrlOrInfo.rawValue`), omitting fields in secondary write paths (`duplicate-decision`), fabricating missing dates/times in UI/service fallbacks, and treating re-approval as a full destructive overwrite instead of a merge-preserving update.
- **2. Build (The Code):**
  - Fixed `AdminIngestionUploadsPage.vue` + `useApi.ts` to parse string `provenance.ticketUrlOrInfo` (supporting bare URLs, embedded URLs, and free/at-door prose cleanly), expose and prefill extracted `doorsTime`/`ticketPrice`/`ageRestriction` in `showForm.notes`, stop fabricating missing dates (`today`) or times (`19:00`), include `ticketUrl` and `notes` in duplicate-resolution `publishData`, and hydrate the legacy upload review modal from linked concert metadata using Eastern time (`formatEasternDateTime`/`parseEasternDateTime`).
  - Hardened `IngestionPublicationService` to preserve existing `concert.ticketUrl` and `concert.description` on `merge` (updating when incoming values are provided), respect explicit `ticketUrl: null` clears on `publish`, and reject missing date/time instead of fabricating `19:00`.
  - Hardened `IngestionService.publishApprovedUploadAsConcert` and `adminListConcertUploads` to join and expose linked concert fields and preserve existing `genre`, `venueId`, `endsAt`, `description`, `ticketUrl`, and multi-band `lineup` on re-approval when omitted.
  - Added focused Jest and Vitest regression tests covering all 5 confirmed P0 findings.
- **3. Boundary / Bug (The Real-World Lesson):**
  - Secondary editorial workflows (duplicate `merge`, legacy upload re-approval) are the most common place for data-integrity regressions because initial happy-path tests only cover first-time creation; explicit regression tests for re-open, merge, clear, and missing-field boundaries prevent silent data loss.
- **4. Broadcast (Content Hook for LinkedIn / X):**
  > "AI extraction is only as trustworthy as the review form and approval path downstream. We audited Nido's entire poster-to-concert pipeline and eliminated 5 silent data-loss bugs—fixing string vs. object provenance parsing, duplicate-merge ticket URL drops, fabricated showtimes, and destructive re-approvals with zero schema migrations."

---

### 🔒 OPS-7.2: OCR Publication State & Re-approval Integrity (`fix/ops-7-2-ocr-publication-state-integrity`)

- **1. Breakthrough (The Concept):**
  - Immutable OCR provenance (`IngestionCandidate.provenance`) and mutable canonical catalog truth (`Concert`) serve different jobs: reopening a published candidate must hydrate the review workspace from the canonical `publishedConcert` (preserving raw OCR separately for audit inspection) while excluding its own `publishedConcertId` from duplicate detection so admins never hit a self-duplicate `409 Conflict` trap.
- **2. Build (The Code):**
  - Hardened `IngestionPublicationService` (`src/ingestion/services/ingestion-publication.service.ts`) so `publishLockedCandidateInTx` and `handleDuplicateDecision` (`merge`/`link`/`reject`) resolve and atomically update `ConcertUpload` (`reviewStatus`, `concertId`, `reviewedByUserId`, `reviewedAt`, and `reviewNotes` without clearing existing notes when omitted), `getCandidate` returns an additive `publishedConcert` summary (venue, sorted lineup, Eastern `startsAt`, genre, ticketUrl, description) while skipping/excluding `publishedConcertId` from `probableDuplicates`, and backend `409 Conflict` / idempotency guards stay intact.
  - Updated `AdminIngestionUploadsPage.vue` + `useApi.ts` to hydrate published candidates from `publishedConcert` + `reviewAudit.reviewNotes` (keeping raw OCR inspectable), render a **Published to Concert Catalog** banner with Eastern time summary and direct links to `/concerts/:slug` and `/admin/concerts`, hide first-time Publish/Merge/Reject actions on published candidates, and refresh **All Poster Uploads** immediately after candidate actions.
  - Added focused Jest and Vitest regression tests (including `TZ=America/Los_Angeles` verification).
- **3. Boundary / Bug (The Real-World Lesson):**
  - Live dev canary testing (`bacon1.jpg`, Dr. Bacon) caught three post-publication UX and state-sync defects that initial first-publish tests missed: stale upload list cache in Tab 2 after Tab 1 publish, raw OCR overwriting approved fields on reopen, and self-matching duplicate detection routing admins into a legitimate `409 Conflict`.
- **4. Broadcast (Content Hook for LinkedIn / X):**
  > "First-time publish is only half of human-in-the-loop review integrity. Reopening an already-published OCR candidate in Nido now hydrates the canonical concert truth, keeps raw OCR provenance intact for audit, syncs the upload queue immediately, and routes admins cleanly to view or edit the live show without self-duplicate 409 traps."

---

### 🚀 OPS-7.2 Stage A: Provision Prod OCR Worker Pipeline & Reconcile Existing Queue (`ops/prod-ocr-worker-stage-a`)

- **1. Breakthrough (The Concept):**
  - Provisioning a production async OCR worker safely requires two stages: Stage A creates `nido-ingestion-worker`, reconciles the pre-existing `ingestion-worker-queue` in `us-east1` via idempotent `terraform import`, and wires least-privilege IAM while keeping `INGESTION_ASYNC_DISPATCH_ENABLED=false` until Stage A outputs the exact live worker URL for Stage B activation.
- **2. Build (The Code):**
  - Enabled `ENABLE_WORKER_PIPELINE=true` in `.github/deploy/environments/prod.env` while keeping `INGESTION_ASYNC_DISPATCH_ENABLED=false`, `INGESTION_WORKER_URL=`, `INGESTION_WORKER_AUDIENCE=`, `SUNDAY_SCHEDULER_PAUSED=true`, `RUN_MIGRATIONS=false`, and `DB_MIGRATIONS_RUN=false`.
  - Added an idempotent `google_cloud_tasks_queue.ingestion_worker[0]` state check and `terraform import` step (guarded by `gcloud tasks queues describe`) in `.github/workflows/deploy-prod.yml`, plus worker URL logging after apply so Stage A captures the exact prod worker URL.
  - Added Stage A coverage in `.github/scripts/prod-env-terraform-config.test.mjs` and `.github/scripts/validate-terraform-plan.test.mjs` confirming the 10-resource prod plan passes `validate-terraform-plan.mjs` without `allow_config_transition`.
  - Polished the All Poster Uploads modal in `client/src/pages/AdminIngestionUploadsPage.vue` (with regression test in `AdminIngestionUploadsPage.spec.ts`) so already-approved uploads linked to a `concertId` show an **Already approved & published** banner and label the action **Update linked concert** (backed by in-place optimistic-locked updates in `IngestionService.publishApprovedUploadAsConcert`).
- **3. Boundary / Bug (The Real-World Lesson):**
  - Auditing live Prod GCP before writing Terraform config caught that `projects/nido-api/locations/us-east1/queues/ingestion-worker-queue` already existed (`RUNNING`) outside Terraform state; adding an idempotent `terraform import` guard prevents a `409 AlreadyExists` failure on Stage A apply while keeping subsequent deploys no-op safe.
- **4. Broadcast (Content Hook for LinkedIn / X):**
  > "Zero-surprise production rollouts separate provisioning from traffic cutover. Stage A of Nido's prod OCR worker pipeline reconciles the existing Cloud Tasks queue into Terraform state, provisions a scale-to-zero Cloud Run worker, and keeps async dispatch dark until the live worker URL is verified."

---

### 🚀 OPS-7.2 Stage B: Activate Prod Asynchronous OCR Dispatch (`ops/prod-ocr-worker-stage-b`)

- **1. Breakthrough (The Concept):**
  - Completing the two-stage prod OCR rollout flips `INGESTION_ASYNC_DISPATCH_ENABLED=true` only after Stage A proves the live `nido-ingestion-worker` URL, keeping the endpoint contract (`INGESTION_WORKER_URL` with `/internal/ingestion/process-job` vs bare-origin `INGESTION_WORKER_AUDIENCE`) consistent with `dev.env` and `IngestionTasksDispatcherService`.
- **2. Build (The Code):**
  - Updated `.github/deploy/environments/prod.env` to enable `INGESTION_ASYNC_DISPATCH_ENABLED=true` with `INGESTION_WORKER_URL=https://nido-ingestion-worker-j6rae2qnpa-ue.a.run.app/internal/ingestion/process-job` and `INGESTION_WORKER_AUDIENCE=https://nido-ingestion-worker-j6rae2qnpa-ue.a.run.app`, while preserving `SUNDAY_SCHEDULER_PAUSED=true`, `RUN_MIGRATIONS=false`, and `DB_MIGRATIONS_RUN=false`.
  - Updated `.github/scripts/prod-env-terraform-config.test.mjs` to assert Stage B prod values and rendered Terraform runtime env vars.
  - Added a focused Stage B transition test in `.github/scripts/validate-terraform-plan.test.mjs` proving `validate-terraform-plan.mjs` accepts updating `INGESTION_ASYNC_DISPATCH_ENABLED`, `INGESTION_WORKER_URL`, and `INGESTION_WORKER_AUDIENCE` on `nido_api` and `nido_worker[0]` without `allow_config_transition=true`, while still rejecting unapproved env drift.
- **3. Boundary / Bug (The Real-World Lesson):**
  - Cross-checking `IngestionTasksDispatcherService` against `dev.env` and `prod.env.example` confirmed that `INGESTION_WORKER_URL` is POSTed verbatim by Cloud Tasks and must include `/internal/ingestion/process-job`, whereas `INGESTION_WORKER_AUDIENCE` stays at the bare Cloud Run origin for OIDC token verification.
- **4. Broadcast (Content Hook for LinkedIn / X):**
  > "Stage B flips the switch on Nido's production async OCR pipeline: Cloud Tasks now dispatches poster extraction jobs directly to the verified Cloud Run worker with OIDC auth, guarded by deterministic Terraform plan tests and zero database migrations."

---

### 🖼️ Issue #297: Show Review Queue Authenticated Poster Previews & Lineup Title Prefill (`fix/issue-297-show-review-poster-preview`)

- **1. Breakthrough (The Concept):**
  - Keeping unapproved poster uploads private on the public `/ingestion/uploads/:id/image` endpoint means admin review surfaces must never bind raw public image URLs to `<img :src>`. Fetching poster assets through the authenticated `/admin/ingestion/uploads/:id/image` endpoint into a per-`uploadId` cached Blob URL map gives reviewers instant thumbnails, main previews, and full-size inspection with zero backend auth weakening and zero object-URL leaks.
- **2. Build (The Code):**
  - Updated `client/src/pages/AdminIngestionUploadsPage.vue` so Show Review Queue thumbnails, the main `Original Poster / Graphic` preview, and the `View Full Size` lightbox modal all render authenticated Blob URLs via `fetchAdminIngestionUploadImageBlob`, with in-flight deduplication, per-`uploadId` caching across candidate switches, stale Blob pruning on queue refresh, and `URL.revokeObjectURL` cleanup on unmount.
  - Updated `selectCandidate` in `client/src/pages/AdminIngestionUploadsPage.vue` to expand pending candidate `Show / Concert Title` prefills cleanly to comma-separated `Headliner, Opener 1, Opener 2` when extracted supporting acts/lineup were omitted from a headliner-only title, without using `w/` or `with` and without affecting published candidate hydration from `publishedConcert.title`.
  - Added focused Vitest regression coverage in `client/src/pages/AdminIngestionUploadsPage.spec.ts` verifying authenticated Blob URL loading, caching, stale pruning, unmount revocation, and comma-separated lineup title prefill.
- **3. Boundary / Bug (The Real-World Lesson):**
  - During the live Prod OCR canary (`nido-api-00009-ll8`), pending uploads correctly returned `401 Unauthorized` on `/ingestion/uploads/:id/image` until published; switching the Show Review Queue to authenticated Blob URLs preserves that privacy boundary while fixing reviewer visibility before approval.
- **4. Broadcast (Content Hook for LinkedIn / X):**
  > "Private-by-default uploads shouldn't break admin review UX. Nido's Show Review Queue now loads pending concert posters through authenticated Blob URLs with automatic object-URL cleanup—keeping unapproved media locked down while reviewers verify showtimes and lineups before publishing."

---

### 🔐 Declarative Cloud Tasks `actAs` IAM Binding (`chore/tf-worker-cloud-tasks-actas-iam`)

- **1. Breakthrough (The Concept):**
  - Enqueuing a Cloud Task with an OIDC token requires not only `roles/cloudtasks.enqueuer` on the queue and `roles/run.invoker` on the worker, but also `roles/iam.serviceAccountUser` (`iam.serviceAccounts.actAs`) for the API runtime service account scoped specifically to the `cloud-tasks-invoker` service account. Codifying this binding as an additive `google_service_account_iam_member` eliminates manual IAM drift across Dev, Prod, and future environments.
- **2. Build (The Code):**
  - Added `google_service_account_iam_member.worker_tasks_act_as` (guarded by `var.enable_worker_pipeline`) in `terraform/main.tf` granting `roles/iam.serviceAccountUser` to `serviceAccount:${var.runtime_service_account}` on `projects/${var.project_id}/serviceAccounts/${var.cloud_tasks_invoker_sa}`.
  - Updated `.github/scripts/validate-terraform-plan.mjs` (resource cap 11 -> 12) to allow `worker_tasks_act_as[0]` narrowly and enforce exact role (`roles/iam.serviceAccountUser`), exact runtime service account member, exact target `cloud_tasks_invoker_sa` / `project_id`, and zero deletions.
  - Added focused unit tests in `.github/scripts/validate-terraform-plan.test.mjs` covering valid `create`/`no-op` plans and rejecting wrong roles, broad or mismatched principals, wrong target service accounts, and destructive actions.
- **3. Boundary / Bug (The Real-World Lesson):**
  - During the Prod OPS-7.2 Stage B canary, `IngestionTasksDispatcherService` surfaced `7 PERMISSION_DENIED: iam.serviceAccounts.actAs` on `cloud-tasks-invoker@nido-api.iam.gserviceaccount.com` because that binding had been granted out-of-band in Dev and omitted from Terraform; `google_service_account_iam_member` is additive and idempotent, so Terraform reconciles cleanly over the live Prod/Dev binding without `terraform import`.
- **4. Broadcast (Content Hook for LinkedIn / X):**
  > "Every manual production hotfix belongs in Terraform the same day. After our Cloud Tasks OIDC canary surfaced a missing `iam.serviceAccounts.actAs` binding in Prod, we codified it as an idempotent, least-privilege `google_service_account_iam_member` with strict CI plan-guardrail tests."
