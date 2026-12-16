# Deployment Overview

This repository is designed for a lightweight but production-minded deployment path using GitHub Actions, Google Cloud Platform, and Firebase Hosting.

The public goal is simple: every reviewed merge to `main` should be buildable, deployable, and traceable without storing long-lived cloud credentials in the repo.

## High-level Architecture

```text
GitHub Pull Request
  -> validation workflow
  -> reviewed merge to main
  -> dev deployment workflow
  -> Cloud Run API + Firebase Hosting client
```

Runtime platform:

- GitHub Actions orchestrates validation and deployment.
- Google Workload Identity Federation lets GitHub Actions authenticate to GCP without committed service account keys.
- Artifact Registry stores the API container image.
- Cloud Run runs the NestJS API.
- Cloud SQL provides PostgreSQL.
- Secret Manager stores runtime secrets.
- Firebase Hosting serves the Vue/Vite client.
- Google Cloud Storage stores ingestion upload assets.

## Pull Request Validation

Pull requests that touch API, client, deployment, or infrastructure-sensitive files run the deployment validation workflow:

```text
.github/workflows/validate-deployment.yml
```

The validation path installs dependencies, runs focused backend tests, builds the API, builds the client, and dry-runs the Firebase Hosting deploy helper.

All pull requests also run a lightweight public repo hygiene workflow:

```text
.github/workflows/pr-hygiene.yml
```

That workflow checks for accidentally tracked local secret files and whitespace errors.

Contributors should still run focused checks locally before opening a PR. The workflow is a safety net, not a replacement for local validation.

## Main Branch Deployment

Merges to `main` trigger the dev deployment workflow:

```text
.github/workflows/deploy-dev.yml
```

That workflow:

- Loads reviewed environment config from `.github/deploy/environments/dev.env`.
- Builds the API and client.
- Authenticates to GCP through Workload Identity Federation.
- Builds and pushes a Cloud Run container image.
- Runs database migrations through a one-shot Cloud Run job when configured.
- Deploys the API to Cloud Run.
- Verifies API health.
- Deploys the client to Firebase Hosting.

## Secrets And Runtime Config

Secrets should not be committed to the repository.

Use:

- Local `.env` files for local-only development.
- GitHub repository variables for public browser config.
- GitHub repository variables for non-secret environment-specific allowlists such as admin emails.
- GitHub repository secrets only when required by CI.
- Google Secret Manager for Cloud Run runtime secrets.

Vite `VITE_*` values are public browser configuration. Do not place private keys or sensitive service credentials in client env values.

## Required Merge Protection

The intended repo policy is:

- Contributors open pull requests from branches.
- Evan Bonertz reviews product direction and merge readiness.
- Code owner approval is required before merging to `main`.
- CI should pass before merge for code changes.
- Direct pushes to `main` should be restricted.

This repository includes `.github/CODEOWNERS`, but GitHub branch protection or repository rulesets must be enabled in GitHub settings for code-owner review to be enforced.

Recommended GitHub settings for `main`:

- Require a pull request before merging.
- Require at least one approving review.
- Require review from Code Owners.
- Dismiss stale approvals when new commits are pushed.
- Require conversation resolution before merging.
- Require the `Public repo hygiene` status check.
- Require deployment validation for code paths once the validation workflow is stable.
- Block force pushes.

## Production Readiness Notes

The current deployment design is appropriate for dev and staged feedback. Before a public production launch, review:

- Cloud SQL tier, backups, and point-in-time recovery.
- API rate limiting or Firebase App Check.
- Production CORS values.
- Swagger/OpenAPI exposure.
- Secret Manager access scope.
- Firebase Hosting security headers.

See [`../.github/DEPLOYMENT_SETUP.md`](../.github/DEPLOYMENT_SETUP.md) for the detailed operational deployment setup.
See [`runbook-cloud-tasks-ocr-worker.md`](runbook-cloud-tasks-ocr-worker.md) for the Cloud Tasks dispatcher and extraction worker operational runbook (covering stuck dispatch, paused queue, worker rollback, and safe replay).

## Production Launch Runbook & Acceptance Status (#260)

- **Production surface:** `https://nido.ezvibes.us` -> Cloud Run `nido-api` in GCP project `nido-api` (`us-east1`, `https://nido-api-j6rae2qnpa-ue.a.run.app`).
- **Verified baseline (2026-12-15, read-only probe):**
  - Last production release: GitHub Actions run `49457550788` -> revision `nido-api-00002-42r` (`sha256:9b4a8d403a8fd8cd32629732955e0e9ed52819a05522b4df7bfbea99b58a891b`).
  - **Confirmed blocker before CORS fix deployment:** Live revision `nido-api-00002-42r` served dev/localhost `CORS_ORIGINS` because `.github/workflows/deploy-prod.yml` read the shared repository variable `vars.CORS_ORIGINS` (which dev depends on), overriding `.github/deploy/environments/prod.env` (`https://nido.ezvibes.us`). Live `OPTIONS /concerts` with `Origin: https://nido.ezvibes.us` returned `204` without `Access-Control-Allow-Origin`.
  - **Frontend drift:** UI PRs `#266` and `#267` merged to `main` after release `49457550788` (`https://nido.ezvibes.us` `Last-Modified: 2026-12-15T04:43:29Z`). The next approved prod release updates both API CORS and the redesigned frontend.
- **Root-cause fix (repo):**
  - `.github/workflows/deploy-prod.yml` now uses `.github/deploy/environments/prod.env` as the authoritative default and only accepts an explicit `vars.PROD_CORS_ORIGINS` override (never shared `vars.CORS_ORIGINS`).
  - `.github/scripts/validate-prod-cors.mjs` runs preflight before build/deploy and rejects dev, localhost, wildcard, non-HTTPS, or missing `https://nido.ezvibes.us` origins.
  - `scripts/smoke-test-api.mjs` runs origin-aware `GET` + `OPTIONS` (`Authorization`) CORS checks and verifies an unapproved origin receives no `Access-Control-Allow-Origin`.
- **Remaining launch acceptance gates (keep `#260` open until verified post-deploy):**
  1. **Browser & auth:** Verify `https://nido.ezvibes.us` loads updated UI, calls prod API without CORS errors, Google sign-in works, authorized admin succeeds, and anonymous/non-admin users are blocked from admin routes.
  2. **Catalog publication (isolated fixture):** Verify pending proposals remain private, approve/reject/stale-edit checks work, public visibility matches contract, and delete recorded synthetic fixture IDs afterward.
  3. **Poster ingestion scope:** Production currently has `ENABLE_WORKER_PIPELINE=false` and `INGESTION_ASYNC_DISPATCH_ENABLED=false` (no private worker provisioned). Either keep poster OCR explicitly deferred for initial launch (ensuring UI does not promise unavailable processing) or complete approved worker provisioning + end-to-end test before enabling.
  4. **Recovery & cost safeguards:** Cloud SQL backups, PITR, and deletion protection are configured; application rollback (`gcloud run services update-traffic nido-api --project nido-api --region us-east1 --to-revisions <REV>=100`) and database recovery rehearsal, plus budget alerts and provider quotas, must be recorded as tested vs. configured.
  5. **Initial content seeding:** Never copy dev Cloud SQL or run `seed:dev:concerts` in production. Follow the human-reviewed seeding playbook on `#260`: canonical NC venues first, then bounded calendar sync -> human review in `/admin/concerts` Proposal Queue after maintainer approval.
- **Rollback reference:** Previous live Cloud Run revision `nido-api-00002-42r` (or revert the release commit on `main` and re-run `deploy-prod.yml`).
