#!/usr/bin/env bash

# setup-gcp-scheduler-newsletter.sh
# Provision GCP Cloud Scheduler Job for Sunday Catalog Intelligence & Weekly Top Picks Editorial Handoff

set -euo pipefail

JOB_NAME="${JOB_NAME:-nido-sunday-catalog-intelligence}"
LOCATION="${LOCATION:-us-east1}"
SCHEDULE="${SCHEDULE:-0 7 * * 0}" # Every Sunday at 7:00 AM America/New_York — prepares editorial handoff ahead of Tuesday 4:20 PM ET newsletter send
TIME_ZONE="${TIME_ZONE:-America/New_York}"
TARGET_URI="${TARGET_URI:-https://nido-api-81555493719.us-east1.run.app/api/newsletter/generate-weekly}"
SCHEDULER_INVOKER_SA="${SCHEDULER_INVOKER_SA:-newsletter-cron-sa@nido-api-9ed65.iam.gserviceaccount.com}"
SCHEDULER_OIDC_AUDIENCE="${SCHEDULER_OIDC_AUDIENCE:-https://nido-api-81555493719.us-east1.run.app}"
DESCRIPTION="Automated Sunday catalog intelligence & newsletter editorial handoff ahead of Tuesday 4:20 PM ET send"

echo "Provisioning GCP Cloud Scheduler OIDC job '${JOB_NAME}' in ${LOCATION} (${SCHEDULE} ${TIME_ZONE})..."

if gcloud scheduler jobs describe "${JOB_NAME}" --location="${LOCATION}" >/dev/null 2>&1; then
  # Clear any legacy static secret headers (e.g. X-Scheduler-Secret) before setting OIDC headers
  gcloud scheduler jobs update http "${JOB_NAME}" \
    --location="${LOCATION}" \
    --clear-headers

  gcloud scheduler jobs update http "${JOB_NAME}" \
    --location="${LOCATION}" \
    --schedule="${SCHEDULE}" \
    --time-zone="${TIME_ZONE}" \
    --uri="${TARGET_URI}" \
    --http-method="POST" \
    --update-headers="Content-Type=application/json" \
    --oidc-service-account-email="${SCHEDULER_INVOKER_SA}" \
    --oidc-token-audience="${SCHEDULER_OIDC_AUDIENCE}" \
    --message-body='{"editionType":"weekly","autoPushToBeehiiv":true}' \
    --description="${DESCRIPTION}"
else
  gcloud scheduler jobs create http "${JOB_NAME}" \
    --location="${LOCATION}" \
    --schedule="${SCHEDULE}" \
    --time-zone="${TIME_ZONE}" \
    --uri="${TARGET_URI}" \
    --http-method="POST" \
    --headers="Content-Type=application/json" \
    --oidc-service-account-email="${SCHEDULER_INVOKER_SA}" \
    --oidc-token-audience="${SCHEDULER_OIDC_AUDIENCE}" \
    --message-body='{"editionType":"weekly","autoPushToBeehiiv":true}' \
    --description="${DESCRIPTION}"
fi

echo "Cloud Scheduler OIDC job '${JOB_NAME}' successfully provisioned!"
