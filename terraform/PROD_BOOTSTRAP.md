# Nido Production Bootstrap & Recovery Runbook

This runbook documents the one-time infrastructure bootstrap, first-deployment procedure, backup/recovery controls, and cost/security guardrails for the production Nido environment (`nido-api` / `https://nido.ezvibes.us`).

> **Scope & Safety:** Routine CI/CD (`deploy-prod.yml`) uses a strict Terraform plan guard (`validate-terraform-plan.mjs`) that only permits image-only updates (plus initial worker pipeline creation) and rejects infrastructure drift or deletions. Never run `deploy-prod.yml` until the bootstrap steps below are complete and `nido_api` is imported into Terraform state.

---

## 1. Environment & State Isolation

| Resource                         | Dev (`nido-api-9ed65`)         | Production (`nido-api`)         |
| -------------------------------- | ------------------------------ | ------------------------------- |
| GCP Project ID                   | `nido-api-9ed65`               | `nido-api`                      |
| Artifact Registry Repo           | `nido`                         | `nido-api-repo`                 |
| Terraform State Bucket           | `nido-api-9ed65-tfstate-dev`   | `nido-tf-state`                 |
| Terraform State Prefix           | `dev/nido-api`                 | `prod/nido-api` (prefix `prod`) |
| Custom Domain / CORS             | `*.web.app` / `localhost:5173` | `https://nido.ezvibes.us`       |
| Swagger Docs (`SWAGGER_ENABLED`) | Optional                       | `false` (disabled in prod)      |

- **State Bucket Security:** `nido-tf-state` must have Uniform Bucket-Level Access, Public Access Prevention (`enforced`), Object Versioning enabled, and a 7-day+ soft-delete policy. Only the production deployer identity and project owners should hold `roles/storage.objectAdmin`.
- **Separate Prefixes:** Always pass `-backend-config="bucket=nido-tf-state" -backend-config="prefix=prod/nido-api"` for production so prod state never collides with dev (`dev/nido-api`).

---

## 2. Required GCP APIs & Service Identities

Enable the required APIs in project `nido-api` before running Terraform or deploying services:

```bash
gcloud services enable \
  run.googleapis.com \
  sqladmin.googleapis.com \
  artifactregistry.googleapis.com \
  secretmanager.googleapis.com \
  cloudtasks.googleapis.com \
  cloudscheduler.googleapis.com \
  --project=nido-api
```

Required service accounts in `nido-api`:

| Identity                                               | Purpose                                                  | Key Least-Privilege Roles                                                                                                                                         |
| ------------------------------------------------------ | -------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `nido-api-runtime@nido-api.iam.gserviceaccount.com`    | Cloud Run API & Worker runtime identity                  | `roles/cloudsql.client`, `roles/secretmanager.secretAccessor` (per-secret), `roles/storage.objectAdmin` (prod ingestion bucket only), `roles/cloudtasks.enqueuer` |
| `cloud-tasks-invoker@nido-api.iam.gserviceaccount.com` | OIDC token identity for Cloud Tasks -> Worker HTTP calls | `roles/run.invoker` on `nido-ingestion-worker`                                                                                                                    |

> **Secret Pinning Rule:** All 6 Secret Manager references in `.github/deploy/environments/prod.env` (`DB_PASSWORD_SECRET`, `FIREBASE_PRIVATE_KEY_SECRET`, `GEMINI_API_KEY_SECRET`, `GOOGLE_CALENDAR_PRIVATE_KEY_SECRET`, `INTERNAL_SCHEDULER_SECRET_NAME`, `BEEHIIV_API_KEY_SECRET`) **must** pin explicit numeric versions (`:1`, `:2`, etc.) — never `:latest` — so rollbacks are deterministic.

---

## 3. Legacy Bucket Audit & Isolation (`nido-concert-image-ingestion-dev`)

A legacy bucket named `nido-concert-image-ingestion-dev` exists in the `nido-api` project. Production **must not** read from or write to this bucket:

1. **Provision a dedicated production bucket** (e.g., `nido-concert-image-ingestion-prod`) in `us-east1` with Uniform Bucket-Level Access and Public Access Prevention.
2. **Audit `nido-concert-image-ingestion-dev`** before production cutover:
   - Check contents and IAM bindings (`gcloud storage buckets get-iam-policy gs://nido-concert-image-ingestion-dev`).
   - Confirm `nido-api-runtime@nido-api.iam.gserviceaccount.com` has **no** IAM binding on `nido-concert-image-ingestion-dev`.
   - Archive or delete stale test objects only after maintainer sign-off.

---

## 4. First-Deployment Bootstrap Procedure (One-Time)

Because `validate-terraform-plan.mjs` requires `google_cloud_run_v2_service.nido_api` to already exist in Terraform state (`no-op` or `update` only), complete this bootstrap once before enabling `deploy-prod.yml`:

1. **Provision Core Stateful Infra (Outside Routine CI/CD):**
   - Create Cloud SQL PostgreSQL instance (e.g., `nido-postgres-prod` in `us-east1`), database `nido`, and user `nido_api` (password stored in Secret Manager).
   - Create Artifact Registry repository `nido-api-repo` (`us-east1`, Docker).
   - Create production GCS ingestion bucket and Secret Manager secrets (version `1` populated for all 6 secrets).
   - Create the `prod` GitHub Environment with required reviewer approval and set `TF_STATE_BUCKET=nido-tf-state` and `TF_STATE_PREFIX=prod/nido-api`.
2. **Create `prod.env`:**
   - Copy `.github/deploy/environments/prod.env.example` to `.github/deploy/environments/prod.env` and replace every `REPLACE_ME_*` value with verified production values and numeric secret versions.
3. **Build & Push Initial Digest-Pinned Image + Run Initial Migrations:**
   - Build the API Docker image, push to `us-east1-docker.pkg.dev/nido-api/nido-api-repo/nido-api@sha256:<digest>`.
   - Create/update the Cloud Run migration job `nido-api-migrations` with that digest and run it once to initialize the schema (`DB_SYNCHRONIZE=false`).
4. **Seed & Import `nido_api` into Terraform State:**
   - Deploy the initial `nido-api` Cloud Run service (or apply `-target=google_cloud_run_v2_service.nido_api` with maintainer approval) using the rendered `prod.env` variables.
   - If created via `gcloud run deploy`, import it into the `prod/nido-api` state:
     ```bash
     terraform init -backend-config="bucket=nido-tf-state" -backend-config="prefix=prod/nido-api"
     terraform import -var-file=prod.tfvars.json google_cloud_run_v2_service.nido_api \
       projects/nido-api/locations/us-east1/services/nido-api
     ```
   - Run `terraform plan -var-file=prod.tfvars.json` and verify there is **zero unexpected drift** before enabling automated `deploy-prod.yml` runs.
5. **Firebase Hosting & Custom Domain (`nido.ezvibes.us`):**
   - Link `nido.ezvibes.us` to the `nido-api` Firebase Hosting site and verify DNS + SSL certificate provisioning.
   - Verify `firebase.json` security headers (`Content-Security-Policy`, `X-Content-Type-Options`, `Referrer-Policy`, `X-Frame-Options`) on `https://nido.ezvibes.us`.

---

## 5. Cloud SQL Backups, PITR & Restore Procedure

### Required Cloud SQL Safeguards

- **Automated Daily Backups:** Enabled (7-day+ retention, backup window during low-traffic overnight EST hours).
- **Point-in-Time Recovery (PITR):** Enabled with binary/WAL log retention (7 days).
- **Deletion Protection:** `deletion-protection` enabled on the Cloud SQL instance.

### Restore Procedure (Incident Recovery)

1. **Freeze All Database Writers & Drain In-Flight Work:**
   - **Stop CI/CD deploys:** Pause/disable `deploy-prod.yml` so no migration jobs or revisions run during recovery.
   - **Pause scheduled & async writers:**
     ```bash
     gcloud scheduler jobs pause --project=nido-api --location=us-east1 <SCHEDULER_JOB_NAME>
     gcloud tasks queues pause ingestion-worker-queue --project=nido-api --location=us-east1
     ```
   - **Block HTTP/API writers & drain Cloud Run:**
     - Temporarily set `nido-api` and `nido-ingestion-worker` to reject or drain traffic (e.g., `gcloud run services update nido-api --ingress=internal --project=nido-api --region=us-east1` or scale `min-instances=0` / `max-instances=0` after draining, or put Firebase Hosting in maintenance mode).
     - Wait for active Cloud Run requests and in-flight Cloud Tasks dispatches to finish (check Cloud Run active instance count = 0 and Cloud Tasks queue `tasksCount` / active tasks = 0) before taking the recovery snapshot/cutover.
2. **Clone / Restore to Target Timestamp:**
   - Prefer `gcloud sql instances clone <PROD_INSTANCE> <RESTORE_INSTANCE> --point-in-time=<RFC3339_TIMESTAMP> --project=nido-api` into a new instance first so the damaged instance remains available for forensics.
   - Verify data integrity (`concerts`, `venues`, `bands`, `users`, `typeorm_migrations`) against the cloned instance.
3. **Cut Over (`SQL_INSTANCE` or In-Place Restore):**
   - **Option A (In-place restore onto `<PROD_INSTANCE>`):** Run `gcloud sql backups restore <BACKUP_ID> --restore-instance=<PROD_INSTANCE> --project=nido-api`.
   - **Option B (Cut over to `<RESTORE_INSTANCE>`):** Update `SQL_INSTANCE=<RESTORE_INSTANCE>` in `prod.env` and trigger an approved `workflow_dispatch` deployment with `allow_config_transition=true` (`ALLOW_CONFIG_TRANSITION=true`). Switching `SQL_INSTANCE` modifies Cloud Run volume/env config, so it **cannot** pass the routine image-only guard and requires the explicit config-transition path.
4. **Verify & Restore Traffic:**
   - Restore `nido-api` ingress (`--ingress=all` / normal traffic routing) and verify `GET /health`, `GET /health/deep`, and authenticated smoke checks return 200.
   - Resume the Cloud Tasks queue (`gcloud tasks queues resume ingestion-worker-queue --project=nido-api --location=us-east1`) and Cloud Scheduler jobs, then re-enable routine `deploy-prod.yml` runs.

---

## 6. Capacity, Spend Limits & Billing Alerts

### Coordinated Capacity & Connection Math

- **API Service:** `CLOUD_RUN_MIN_INSTANCES=1`, `CLOUD_RUN_MAX_INSTANCES=5`, `CLOUD_RUN_CONCURRENCY=80`, `DB_POOL_MAX=5` (max 25 API DB connections).
- **Ingestion Worker:** `WORKER_CLOUD_RUN_MIN_INSTANCES=0`, `WORKER_CLOUD_RUN_MAX_INSTANCES=2`, `WORKER_CLOUD_RUN_CONCURRENCY=2`, `DB_POOL_MAX=5` (max 10 worker DB connections).
- **Cloud Tasks Queue:** `CLOUD_TASKS_DISPATCH_RATE=2`, `CLOUD_TASKS_MAX_CONCURRENCY=4` (matches `2 * 2 = 4` max worker slots).
- **Total Worst-Case DB Connections:** `25 + 10 = 35` connections (fits comfortably within `db-g1-small` / `db-custom-1-3840` Cloud SQL limits without exhausting connections).

### Billing & Spend Guardrails

- Configure a GCP Billing Budget on project `nido-api` with alert thresholds at **50%**, **80%**, and **100%** of monthly budget, routed to maintainer email/PubSub notifications.
- Monitor Gemini API token usage (`GEMINI_MODEL`) and Cloud Run instance hours weekly during initial launch.
