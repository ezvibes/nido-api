# OPS-6 Runbook: Sunday Catalog Intelligence OIDC Scheduler & Private Artifact Storage

> **Issue:** #245 (`NIDO-OPS-001.6` / `OPS-6`)
> **Owner:** Maintainers (approval gates) & Ops Runtime (`nido-api` + `nido-ingestion-worker`)
> **Status:** Provisioned paused-by-default in `dev` (`SUNDAY_SCHEDULER_PAUSED=true`); disabled in `prod` (deferred to #260).

---

## 1. Trigger Contract

| Property                       | Value                                                                                                                                              |
| :----------------------------- | :------------------------------------------------------------------------------------------------------------------------------------------------- |
| **HTTP Endpoint**              | `POST https://<nido-api-uri>/api/newsletter/editions/sunday-pack/trigger`                                                                          |
| **Cloud Scheduler Job**        | `nido-sunday-catalog-intelligence` (`us-east1`)                                                                                                    |
| **Cron & Time Zone**           | `0 7 * * 0` (`America/New_York`) — Every Sunday at 7:00 AM ET                                                                                      |
| **Default State**              | `paused = true` (must never auto-arm on deploy)                                                                                                    |
| **Auth**                       | Google OIDC Bearer token (`SchedulerOrAdminGuard` Path A) — zero static secret headers                                                             |
| **OIDC Service Account**       | `cloud-tasks-invoker@nido-api-9ed65.iam.gserviceaccount.com` (`SCHEDULER_INVOKER_SA`)                                                              |
| **OIDC Audience**              | `https://nido-api-6aeoepqmkq-ue.a.run.app` (`SCHEDULER_OIDC_AUDIENCE`)                                                                             |
| **Request Payload**            | `{"dryRun":false}` (optional `windowKey` in `YYYY-MM-DD` Tuesday anchor format; omitted resolves canonical upcoming Tuesday in `America/New_York`) |
| **HTTP Response**              | `202 Accepted` with `{ accepted, dryRun, deduplicated, runId, workflowId, windowKey, status, dispatched }`                                         |
| **Attempt Deadline & Retries** | `30s` HTTP deadline; up to `3` retries (`10s`–`60s` backoff, `300s` max retry duration, `2` doublings)                                             |

### Async Dispatch & Idempotency Semantics

1. **Fail-fast config guard:** Before creating an `agent_runs` row, `POST /api/newsletter/editions/sunday-pack/trigger` calls `WorkflowTasksDispatcherService.assertConfigured()`. Misconfigured Cloud Tasks env fails immediately with `503 Service Unavailable` instead of stranding an undispatched run.
2. **Idempotent Sunday dispatch:** `WorkflowRunnerService.startOrDeduplicateRun(...)` keys the run by `${workflowId}:${windowKey}:${env}` via `agent_runs.idempotency_key` (`triggerType='cron'`). Duplicate Cloud Scheduler deliveries for the same `windowKey` return `202 Accepted` with `deduplicated: true` and the existing `runId` — skipping re-dispatch for already-running/completed runs (`dispatched: false`) while preserving queued-run recovery (`dispatched: true` when `status === 'queued'`), producing zero duplicate runs, source syncs, GCS artifacts, or approval items.
3. **Cloud Tasks handoff:** `WorkflowTasksDispatcherService.dispatchRun(run.id)` enqueues task `workflow-<runId>` (deduplicated on gRPC `ALREADY_EXISTS` code `6`) targeting `nido-ingestion-worker` at `/internal/workflows/execute-step`.
4. **Distinct Monday Delta Refresh:** Intentional Monday admin refreshes use `POST /api/newsletter/editions/:windowKey/delta-refresh`, which invokes `SundayCatalogIntelligenceWorkflowService.runDeltaRefresh(...)` directly with the Beehiiv external-edit guard and remains completely distinct from the Sunday scheduled run.
5. **Read-only dry-run (`{"dryRun":true}`):** Calls `runDeltaRefresh(windowKey, { dryRun: true, skipSourceSync: true })` without calling `startOrDeduplicateRun` or `dispatchRun`. Performs zero Beehiiv writes, zero source reconciliation, zero catalog/edition/approval/GCS mutations, and never consumes the real Sunday `idempotencyKey`.

---

## 2. Private GCS Artifact Storage & Verification

| Property                      | Value                                                                                                                                                                                                                                                                                                                      |
| :---------------------------- | :------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Dev Bucket**                | `gs://nido-api-9ed65-ops-artifacts-dev` (`us-east1`)                                                                                                                                                                                                                                                                       |
| **Access Controls**           | `uniform_bucket_level_access = true`, `public_access_prevention = "enforced"`, `force_destroy = false`                                                                                                                                                                                                                     |
| **IAM**                       | Bucket-scoped `roles/storage.objectUser` for `nido-api-runtime@nido-api-9ed65.iam.gserviceaccount.com` (and worker SA if distinct) — never project-wide Storage Admin, never `allUsers`                                                                                                                                    |
| **Lifecycle Cleanup**         | Delete objects older than `90` days; `versioning.enabled = false`; no `retention_policy` lock                                                                                                                                                                                                                              |
| **Soft-Delete & Cost Bounds** | GCS default 7-day soft-delete applies automatically on object deletion (retaining deleted bytes for 7 days before permanent purge). Weekly JSON/Markdown editorial pack artifacts average `< 500 KB/week` (~`6 MB` active across 90 days), keeping total monthly GCS storage + operations cost well under **$0.05/month**. |

### Verifying `gs://` Objects & SHA-256 Integrity

```bash
# List staged artifacts for a canonical Tuesday windowKey (e.g. 2026-04-21)
# OpsArtifactStore object layout: ops-artifacts/<windowKey>/<runId>/<kind>-<shortHash>.json
gcloud storage ls -l "gs://nido-api-9ed65-ops-artifacts-dev/ops-artifacts/2026-04-21/**"

# Download an artifact and compare its SHA-256 hash against the ArtifactRef recorded in agent_runs
gcloud storage cp "gs://nido-api-9ed65-ops-artifacts-dev/ops-artifacts/<windowKey>/<runId>/<kind>-<shortHash>.json" /tmp/ops-artifact.json
shasum -a 256 /tmp/ops-artifact.json
```

---

## 3. Legacy `INTERNAL_SCHEDULER_SECRET` Caller Inventory

The `SchedulerOrAdminGuard` Path C (`X-Scheduler-Secret` / `X-Internal-Secret`) fallback **remains active** during rollout so existing automations do not break before Stage 3 cutover:

1. **Legacy Tuesday Cloud Scheduler job:** `nido-weekly-newsletter-generator` (Tuesday 9:00 AM ET, targeting `/api/newsletter/generate-weekly`).
2. **Legacy provisioning helper script:** `scripts/setup-gcp-scheduler-newsletter.sh` (references `/api/newsletter/generate-weekly` for historical manual setup).
3. **Manual admin / curl smoke callers:** Any ad-hoc maintainer scripts invoking `/api/newsletter/*` with `X-Scheduler-Secret` while transitioning to Firebase Admin Bearer tokens or OIDC.

Path C removal is intentionally deferred until after Stage 4 confirms live Sunday OIDC execution and all legacy callers are paused or migrated.

---

## 4. Four-Stage Rollout & Activation Plan

> **Explicit maintainer approval is required at each stage gate.** Never unpause or modify live Cloud Scheduler jobs autonomously.

### Pre-Apply IAM Checklist (`nido-api-9ed65`)

Before the first Terraform apply provisions the OPS-6 bucket and paused Cloud Scheduler job, verify that `github-deployer@nido-api-9ed65.iam.gserviceaccount.com` holds:

- `roles/storage.admin` (create bucket + bucket-scoped IAM bindings in `nido-api-9ed65`),
- `roles/cloudscheduler.admin` (create/update Cloud Scheduler jobs in `nido-api-9ed65`), and
- `roles/iam.serviceAccountUser` (`iam.serviceAccounts.actAs`) on `cloud-tasks-invoker@nido-api-9ed65.iam.gserviceaccount.com` (required to attach `oidc_token.service_account_email`).

### Stage 1 — Authenticated Read-Only Dry-Run Verification

Trigger the endpoint with an authenticated Firebase Admin Bearer token (or OIDC token) and `{"dryRun":true}`:

```bash
curl -i -X POST \
  "https://nido-api-6aeoepqmkq-ue.a.run.app/api/newsletter/editions/sunday-pack/trigger" \
  -H "Authorization: Bearer ${FIREBASE_ADMIN_ID_TOKEN}" \
  -H "Content-Type: application/json" \
  -d '{"dryRun":true}'
```

**Gate Criteria:**

- Returns `202 Accepted` with `dryRun: true`, `dispatched: false`, and canonical Tuesday `windowKey`.
- Zero new `agent_runs` rows, zero GCS objects written, zero Beehiiv drafts created/modified, zero source syncs executed.

### Stage 2 — Observed Fixture-Based Run Verification

Run a single observed non-dry-run trigger for an upcoming Tuesday `windowKey` (via admin Bearer token or manual `gcloud scheduler jobs run nido-sunday-catalog-intelligence --location=us-east1` while still paused):

**Gate Criteria:**

- Approved-only catalog concerts used as inputs (zero pending/unapproved leaks).
- `gs://nido-api-9ed65-ops-artifacts-dev/...` objects exist and their SHA-256 digests match `agent_runs` `ArtifactRef` entries.
- Exactly one pending `agent_approval_requests` item created in Nido.
- Exactly one `[SUNDAY DRAFT]` Beehiiv draft staged for the `windowKey`.
- Re-delivering the same `windowKey` trigger returns `deduplicated: true` with the same `runId`.
- Running Monday `POST /api/newsletter/editions/<windowKey>/delta-refresh` preserves external Beehiiv edits (fail-closed external-edit conflict guard).

### Stage 3 — Zero-Overlap Cutover (Pause Legacy Tuesday Job → Unpause Sunday Job)

Pause the legacy Tuesday job **immediately before** unpausing the Sunday OIDC job (retaining the legacy job's full configuration for instant rollback):

```bash
# 1. Pause legacy Tuesday 9:00 AM ET job (do NOT delete — retain for rollback)
gcloud scheduler jobs pause nido-weekly-newsletter-generator \
  --project=nido-api-9ed65 \
  --location=us-east1

# 2. Verify legacy job state is PAUSED
gcloud scheduler jobs describe nido-weekly-newsletter-generator \
  --project=nido-api-9ed65 \
  --location=us-east1 \
  --format="value(name,state)"

# 3. Unpause the new OPS-6 Sunday 7:00 AM ET OIDC job
gcloud scheduler jobs resume nido-sunday-catalog-intelligence \
  --project=nido-api-9ed65 \
  --location=us-east1

# 4. Verify OPS-6 job state is ENABLED
gcloud scheduler jobs describe nido-sunday-catalog-intelligence \
  --project=nido-api-9ed65 \
  --location=us-east1 \
  --format="value(name,state,schedule,timeZone)"
```

_(Note: Once unpaused in GCP, update `SUNDAY_SCHEDULER_PAUSED=false` in `.github/deploy/environments/dev.env` via PR so future Terraform applies preserve the active state.)_

### Stage 4 — First Genuine Sunday 7:00 AM ET OIDC Observation

- Observe the first live Sunday 7:00 AM ET scheduled invocation in Cloud Logging, `/admin/agents`, and Beehiiv.
- Confirm OIDC principal (`cloud-tasks-invoker@nido-api-9ed65.iam.gserviceaccount.com`), `202 Accepted` dispatch, completed worker steps, GCS artifact integrity, and clean `[SUNDAY DRAFT]` handoff.
- Only after Stage 4 succeeds should Issue #245 be closed and `NIDO-OPS-001` declared complete.

---

## 5. Failure Visibility & Emergency Rollback

### Failure & Fallback Visibility

- **Admin UI:** Inspect `/admin/agents` (`AdminAgentSupervisorPage.vue`) and `/admin/weekly-picks` (`AdminWeeklyPicksPage.vue`) for run status, `fallback_pack_only` warnings, and 1-click retry controls.
- **Database:** Query `agent_runs` and `agent_run_events` filtered by `workflow_id = 'ops.sunday-catalog-intelligence@v1'` and `window_key`.
- **Fallback behavior:** If Beehiiv staging fails after Step 7a succeeds, the run records `fallback_pack_only`, preserves all GCS artifacts + Nido approval request, and surfaces a warning for manual retry without losing editorial work.

### Instant Schedule Rollback (Restore Legacy Tuesday Job)

If the Sunday OIDC job misbehaves or needs to be halted immediately:

```bash
# 1. Pause the OPS-6 Sunday OIDC job immediately
gcloud scheduler jobs pause nido-sunday-catalog-intelligence \
  --project=nido-api-9ed65 \
  --location=us-east1

# 2. Resume the retained legacy Tuesday 9:00 AM ET job
gcloud scheduler jobs resume nido-weekly-newsletter-generator \
  --project=nido-api-9ed65 \
  --location=us-east1
```
