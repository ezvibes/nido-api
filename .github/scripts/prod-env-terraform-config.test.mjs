import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { renderTerraformVars } from './render-terraform-vars.mjs';

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const prodExamplePath = resolve(
  repoRoot,
  '.github/deploy/environments/prod.env.example',
);
const prodEnvPath = resolve(repoRoot, '.github/deploy/environments/prod.env');

const parseEnvFile = (filePath) => {
  const raw = readFileSync(filePath, 'utf8');
  const entries = {};
  for (const line of raw.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    const eqIndex = trimmed.indexOf('=');
    assert(eqIndex > 0, `Malformed env line in ${filePath}: ${line}`);
    const key = trimmed.slice(0, eqIndex).trim();
    const value = trimmed.slice(eqIndex + 1).trim();
    entries[key] = value;
  }
  return { raw, entries };
};

const forbiddenDevReferences = [
  'nido-api-9ed65',
  'nido-concert-image-ingestion-dev',
  'nido-api-6aeoepqmkq',
  '81555493719',
  'localhost',
];

const requiredFirebaseClientKeys = [
  'VITE_FIREBASE_AUTH_DOMAIN',
  'VITE_FIREBASE_PROJECT_ID',
  'VITE_FIREBASE_STORAGE_BUCKET',
  'VITE_FIREBASE_MESSAGING_SENDER_ID',
  'VITE_FIREBASE_APP_ID',
  'VITE_FIREBASE_MEASUREMENT_ID',
  'VITE_API_BASE_URL',
];

const requiredSecretKeys = [
  'DB_PASSWORD_SECRET',
  'FIREBASE_PRIVATE_KEY_SECRET',
  'GEMINI_API_KEY_SECRET',
  'GOOGLE_CALENDAR_PRIVATE_KEY_SECRET',
  'INTERNAL_SCHEDULER_SECRET_NAME',
  'BEEHIIV_API_KEY_SECRET',
];

function assertValidProdConfig(filePath, { requireConcreteValues }) {
  const { raw, entries } = parseEnvFile(filePath);

  for (const forbidden of forbiddenDevReferences) {
    assert(
      !raw.includes(forbidden),
      `${filePath} must not contain dev reference "${forbidden}"`,
    );
  }

  assert.equal(entries.PROJECT_ID, 'nido-api');
  assert.equal(entries.REPO, 'nido-api-repo');
  assert.equal(entries.REGION, 'us-east1');
  assert.equal(entries.FIREBASE_PROJECT_ID, 'nido-api');
  assert.equal(entries.FIREBASE_HOSTING_SITE, 'nido-api');
  assert.equal(entries.CORS_ORIGINS, 'https://nido.ezvibes.us');
  assert.equal(entries.PUBLIC_WEB_ORIGIN, 'https://nido.ezvibes.us');
  assert.equal(entries.SWAGGER_ENABLED, 'false');
  assert.equal(entries.DB_MIGRATIONS_RUN, 'false');
  assert.equal(
    entries.RUNTIME_SERVICE_ACCOUNT,
    'nido-api-runtime@nido-api.iam.gserviceaccount.com',
  );
  assert.equal(
    entries.WORKER_RUNTIME_SERVICE_ACCOUNT,
    'nido-api-runtime@nido-api.iam.gserviceaccount.com',
  );
  assert.equal(
    entries.CLOUD_TASKS_INVOKER_SA,
    'cloud-tasks-invoker@nido-api.iam.gserviceaccount.com',
  );

  for (const key of requiredFirebaseClientKeys) {
    assert(
      Object.hasOwn(entries, key),
      `${filePath} is missing required Firebase client key ${key}`,
    );
  }

  for (const key of requiredSecretKeys) {
    const val = entries[key];
    assert(val, `${filePath} is missing required secret key ${key}`);
    assert(
      !val.endsWith(':latest'),
      `${filePath} secret ${key} must not pin :latest`,
    );
    assert(
      val.includes(':'),
      `${filePath} secret ${key} must include a version pin`,
    );
    if (requireConcreteValues) {
      assert(
        /:[1-9][0-9]*$/.test(val),
        `${filePath} secret ${key} must pin a concrete numeric version`,
      );
    }
  }

  const dbPoolMax = Number(entries.DB_POOL_MAX);
  const apiMaxInstances = Number(entries.CLOUD_RUN_MAX_INSTANCES);
  const workerMaxInstances = Number(entries.WORKER_CLOUD_RUN_MAX_INSTANCES);
  const workerConcurrency = Number(entries.WORKER_CLOUD_RUN_CONCURRENCY);
  const tasksMaxConcurrency = Number(entries.CLOUD_TASKS_MAX_CONCURRENCY);

  assert(
    Number.isInteger(dbPoolMax) && dbPoolMax >= 1,
    'DB_POOL_MAX must be a positive integer',
  );
  assert(
    Number.isInteger(apiMaxInstances) && apiMaxInstances >= 1,
    'CLOUD_RUN_MAX_INSTANCES must be a positive integer',
  );
  assert(
    Number.isInteger(workerMaxInstances) && workerMaxInstances >= 1,
    'WORKER_CLOUD_RUN_MAX_INSTANCES must be a positive integer',
  );
  assert(
    tasksMaxConcurrency <= workerMaxInstances * workerConcurrency,
    'CLOUD_TASKS_MAX_CONCURRENCY must not exceed worker capacity',
  );

  if (requireConcreteValues) {
    for (const [key, value] of Object.entries(entries)) {
      assert(
        !value.includes('REPLACE_ME') && value !== '__FROM_GITHUB_VAR__',
        `${filePath} still has placeholder value for ${key}`,
      );
    }

    if (entries.INGESTION_ASYNC_DISPATCH_ENABLED === 'true') {
      for (const workerKey of [
        'INGESTION_WORKER_URL',
        'INGESTION_WORKER_AUDIENCE',
      ]) {
        const workerVal = entries[workerKey];
        assert(
          workerVal,
          `${filePath} must set ${workerKey} when INGESTION_ASYNC_DISPATCH_ENABLED=true`,
        );
        const parsed = new URL(workerVal);
        assert.equal(
          parsed.protocol,
          'https:',
          `${filePath} ${workerKey} must use https://`,
        );
      }
    }
  }
}

test('prod.env.example has verified prod identifiers, pinned secrets, and zero dev refs', () => {
  assert(existsSync(prodExamplePath), 'prod.env.example must exist');
  assertValidProdConfig(prodExamplePath, { requireConcreteValues: false });

  if (existsSync(prodEnvPath)) {
    assertValidProdConfig(prodEnvPath, { requireConcreteValues: true });
  }
});

test('renderTerraformVars wires SWAGGER_ENABLED and DB_POOL_MAX cleanly', () => {
  const vars = renderTerraformVars({
    PROJECT_ID: 'nido-api',
    REGION: 'us-east1',
    SERVICE: 'nido-api',
    TERRAFORM_API_IMAGE: `us-east1-docker.pkg.dev/nido-api/nido-api-repo/nido-api@sha256:${'b'.repeat(64)}`,
    RUNTIME_SERVICE_ACCOUNT:
      'nido-api-runtime@nido-api.iam.gserviceaccount.com',
    SQL_CONNECTION: 'nido-api:us-east1:nido-postgres-prod',
    CLOUD_RUN_MEMORY: '1Gi',
    CLOUD_RUN_CPU: '1',
    CLOUD_RUN_CONCURRENCY: '80',
    CLOUD_RUN_TIMEOUT: '300',
    CLOUD_RUN_MIN_INSTANCES: '1',
    CLOUD_RUN_MAX_INSTANCES: '5',
    DB_USER: 'nido_api',
    DB_NAME: 'nido',
    DB_POOL_MAX: '5',
    DB_MIGRATIONS_RUN: 'false',
    DB_MIGRATION_TRANSACTION_MODE: 'each',
    ADMIN_EMAILS: 'admin@ezvibes.us',
    GCS_INGESTION_BUCKET: 'nido-concert-image-ingestion-prod',
    GEMINI_MODEL: 'gemini-3.6-flash',
    CONCERT_GENRE_OPTIONS: 'Jazz,Rock',
    CONCERT_SYNC_GEMINI_ENABLED: 'false',
    CONCERT_SYNC_MAX_EVENTS_PER_JOB: '25',
    GOOGLE_CALENDAR_SERVICE_ACCOUNT_EMAIL:
      'sync-doctor-calendar@nido-api.iam.gserviceaccount.com',
    CORS_ORIGINS: 'https://nido.ezvibes.us',
    PUBLIC_WEB_ORIGIN: 'https://nido.ezvibes.us',
    SWAGGER_ENABLED: 'false',
    BEEHIIV_PUBLICATION_ID: 'pub_83e3968e-2648-46bd-b71b-ac9a35e4bab4',
    DB_PASSWORD_SECRET: 'nido-db-password:1',
    FIREBASE_PRIVATE_KEY_SECRET: 'nido-firebase-private-key:1',
    GEMINI_API_KEY_SECRET: 'nido-gemini-api-key:1',
    GOOGLE_CALENDAR_PRIVATE_KEY_SECRET: 'nido-google-calendar-private-key:1',
    BEEHIIV_API_KEY_SECRET: 'nido-beehiiv-api-key:1',
    INTERNAL_SCHEDULER_SECRET_NAME: 'nido-scheduler-secret:1',
  });

  assert.equal(vars.runtime_env.SWAGGER_ENABLED, 'false');
  assert.equal(vars.runtime_env.DB_POOL_MAX, '5');
  assert.equal(vars.runtime_env.CORS_ORIGINS, 'https://nido.ezvibes.us');
  assert.equal(vars.runtime_env.PUBLIC_WEB_ORIGIN, 'https://nido.ezvibes.us');
});

test('renderTerraformVars rejects missing or non-https worker endpoints when async dispatch is enabled', () => {
  const baseProdEnv = {
    PROJECT_ID: 'nido-api',
    REGION: 'us-east1',
    SERVICE: 'nido-api',
    TERRAFORM_API_IMAGE: `us-east1-docker.pkg.dev/nido-api/nido-api-repo/nido-api@sha256:${'b'.repeat(64)}`,
    RUNTIME_SERVICE_ACCOUNT:
      'nido-api-runtime@nido-api.iam.gserviceaccount.com',
    SQL_CONNECTION: 'nido-api:us-east1:nido-postgres-prod',
    CLOUD_RUN_MEMORY: '1Gi',
    CLOUD_RUN_CPU: '1',
    CLOUD_RUN_CONCURRENCY: '80',
    CLOUD_RUN_TIMEOUT: '300',
    CLOUD_RUN_MIN_INSTANCES: '1',
    CLOUD_RUN_MAX_INSTANCES: '5',
    DB_USER: 'nido_api',
    DB_NAME: 'nido',
    DB_POOL_MAX: '5',
    DB_MIGRATIONS_RUN: 'false',
    DB_MIGRATION_TRANSACTION_MODE: 'each',
    ADMIN_EMAILS: 'admin@ezvibes.us',
    GCS_INGESTION_BUCKET: 'nido-concert-image-ingestion-prod',
    GEMINI_MODEL: 'gemini-3.6-flash',
    CONCERT_GENRE_OPTIONS: 'Jazz,Rock',
    CONCERT_SYNC_GEMINI_ENABLED: 'false',
    CONCERT_SYNC_MAX_EVENTS_PER_JOB: '25',
    GOOGLE_CALENDAR_SERVICE_ACCOUNT_EMAIL:
      'sync-doctor-calendar@nido-api.iam.gserviceaccount.com',
    CORS_ORIGINS: 'https://nido.ezvibes.us',
    PUBLIC_WEB_ORIGIN: 'https://nido.ezvibes.us',
    SWAGGER_ENABLED: 'false',
    BEEHIIV_PUBLICATION_ID: 'pub_83e3968e-2648-46bd-b71b-ac9a35e4bab4',
    DB_PASSWORD_SECRET: 'nido-db-password:1',
    FIREBASE_PRIVATE_KEY_SECRET: 'nido-firebase-private-key:1',
    GEMINI_API_KEY_SECRET: 'nido-gemini-api-key:1',
    GOOGLE_CALENDAR_PRIVATE_KEY_SECRET: 'nido-google-calendar-private-key:1',
    BEEHIIV_API_KEY_SECRET: 'nido-beehiiv-api-key:1',
    INTERNAL_SCHEDULER_SECRET_NAME: 'nido-scheduler-secret:1',
  };

  assert.throws(
    () =>
      renderTerraformVars({
        ...baseProdEnv,
        INGESTION_ASYNC_DISPATCH_ENABLED: 'true',
        INGESTION_WORKER_URL: '',
        INGESTION_WORKER_AUDIENCE: '',
      }),
    /Missing or placeholder deployment value: INGESTION_WORKER_URL/,
  );

  assert.throws(
    () =>
      renderTerraformVars({
        ...baseProdEnv,
        INGESTION_ASYNC_DISPATCH_ENABLED: 'true',
        INGESTION_WORKER_URL:
          'http://nido-ingestion-worker.run.app/internal/ingestion/process-job',
        INGESTION_WORKER_AUDIENCE: 'https://nido-ingestion-worker.run.app',
      }),
    /INGESTION_WORKER_URL must use https:\/\//,
  );

  assert.throws(
    () =>
      renderTerraformVars({
        ...baseProdEnv,
        INGESTION_ASYNC_DISPATCH_ENABLED: 'true',
        INGESTION_WORKER_URL:
          'https://nido-ingestion-worker.run.app/internal/ingestion/process-job',
        INGESTION_WORKER_AUDIENCE: 'not-a-url',
      }),
    /Invalid URL deployment value: INGESTION_WORKER_AUDIENCE/,
  );

  const valid = renderTerraformVars({
    ...baseProdEnv,
    INGESTION_ASYNC_DISPATCH_ENABLED: 'true',
    INGESTION_WORKER_URL:
      'https://nido-ingestion-worker-828404148775.us-east1.run.app/internal/ingestion/process-job',
    INGESTION_WORKER_AUDIENCE:
      'https://nido-ingestion-worker-828404148775.us-east1.run.app',
  });
  assert.equal(valid.runtime_env.INGESTION_ASYNC_DISPATCH_ENABLED, 'true');
  assert.equal(
    valid.runtime_env.INGESTION_WORKER_AUDIENCE,
    'https://nido-ingestion-worker-828404148775.us-east1.run.app',
  );
  assert.equal(valid.enable_ops_artifacts_bucket, false);
  assert.equal(valid.enable_sunday_scheduler, false);
  assert.equal(valid.sunday_scheduler_paused, true);
});

test('prod.env.example keeps OPS-6 disabled by default while prod.env enables OPS-6 with paused Sunday scheduler', () => {
  const exampleEntries = parseEnvFile(prodExamplePath).entries;
  assert.equal(exampleEntries.ENABLE_OPS_ARTIFACTS_BUCKET, 'false');
  assert.equal(exampleEntries.OPS_ARTIFACTS_BUCKET, '');
  assert.equal(exampleEntries.ENABLE_SUNDAY_SCHEDULER, 'false');
  assert.equal(exampleEntries.SUNDAY_SCHEDULER_PAUSED, 'true');
  assert.equal(exampleEntries.SCHEDULER_INVOKER_SA, '');
  assert.equal(exampleEntries.SCHEDULER_OIDC_AUDIENCE, '');

  assert(existsSync(prodEnvPath), 'prod.env must exist');
  const { entries } = parseEnvFile(prodEnvPath);
  assert.equal(entries.RUN_MIGRATIONS, 'false');
  assert.equal(entries.ENABLE_OPS_ARTIFACTS_BUCKET, 'true');
  assert.equal(entries.OPS_ARTIFACTS_BUCKET, 'nido-api-ops-artifacts-prod');
  assert.equal(entries.ENABLE_SUNDAY_SCHEDULER, 'true');
  assert.equal(
    entries.SUNDAY_SCHEDULER_JOB_NAME,
    'nido-sunday-catalog-intelligence',
  );
  assert.equal(entries.SUNDAY_SCHEDULER_PAUSED, 'true');
  assert.equal(
    entries.SCHEDULER_INVOKER_SA,
    'cloud-tasks-invoker@nido-api.iam.gserviceaccount.com',
  );
  assert.equal(
    entries.SCHEDULER_OIDC_AUDIENCE,
    'https://nido-api-j6rae2qnpa-ue.a.run.app',
  );

  const rendered = renderTerraformVars({
    ...entries,
    SQL_CONNECTION: `${entries.PROJECT_ID}:${entries.REGION}:${entries.SQL_INSTANCE}`,
    TERRAFORM_API_IMAGE: `us-east1-docker.pkg.dev/nido-api/nido-api-repo/nido-api@sha256:${'c'.repeat(64)}`,
  });
  assert.equal(rendered.enable_ops_artifacts_bucket, true);
  assert.equal(
    rendered.ops_artifacts_bucket_name,
    'nido-api-ops-artifacts-prod',
  );
  assert.equal(rendered.enable_sunday_scheduler, true);
  assert.equal(
    rendered.sunday_scheduler_job_name,
    'nido-sunday-catalog-intelligence',
  );
  assert.equal(rendered.sunday_scheduler_paused, true);
  assert.equal(
    rendered.scheduler_invoker_sa,
    'cloud-tasks-invoker@nido-api.iam.gserviceaccount.com',
  );
  assert.equal(
    rendered.scheduler_oidc_audience,
    'https://nido-api-j6rae2qnpa-ue.a.run.app',
  );
  assert.equal(
    rendered.runtime_env.OPS_ARTIFACTS_BUCKET,
    'nido-api-ops-artifacts-prod',
  );
  assert.equal(
    rendered.runtime_env.SCHEDULER_INVOKER_SA,
    'cloud-tasks-invoker@nido-api.iam.gserviceaccount.com',
  );
  assert.equal(
    rendered.runtime_env.SCHEDULER_OIDC_AUDIENCE,
    'https://nido-api-j6rae2qnpa-ue.a.run.app',
  );
});

test('deploy-dev.yml and deploy-prod.yml export all 7 OPS-6 env vars into GITHUB_ENV', () => {
  const ops6WorkflowKeys = [
    'ENABLE_OPS_ARTIFACTS_BUCKET',
    'OPS_ARTIFACTS_BUCKET',
    'ENABLE_SUNDAY_SCHEDULER',
    'SUNDAY_SCHEDULER_JOB_NAME',
    'SUNDAY_SCHEDULER_PAUSED',
    'SCHEDULER_INVOKER_SA',
    'SCHEDULER_OIDC_AUDIENCE',
  ];

  for (const workflowRelPath of [
    '.github/workflows/deploy-dev.yml',
    '.github/workflows/deploy-prod.yml',
  ]) {
    const content = readFileSync(resolve(repoRoot, workflowRelPath), 'utf8');
    for (const key of ops6WorkflowKeys) {
      assert(
        content.includes(`echo "${key}=`),
        `${workflowRelPath} must export ${key} into GITHUB_ENV`,
      );
    }
  }
});

test('prod.env enables OPS-7.2 Stage B async OCR dispatch with verified prod worker URL and deploy-prod.yml reconciles existing queue', () => {
  assert(existsSync(prodEnvPath), 'prod.env must exist');
  const { entries } = parseEnvFile(prodEnvPath);

  assert.equal(entries.ENABLE_WORKER_PIPELINE, 'true');
  assert.equal(entries.INGESTION_ASYNC_DISPATCH_ENABLED, 'true');
  assert.equal(
    entries.INGESTION_WORKER_URL,
    'https://nido-ingestion-worker-j6rae2qnpa-ue.a.run.app/internal/ingestion/process-job',
  );
  assert.equal(
    entries.INGESTION_WORKER_AUDIENCE,
    'https://nido-ingestion-worker-j6rae2qnpa-ue.a.run.app',
  );
  assert.equal(entries.WORKER_SERVICE, 'nido-ingestion-worker');
  assert.equal(
    entries.WORKER_RUNTIME_SERVICE_ACCOUNT,
    'nido-api-runtime@nido-api.iam.gserviceaccount.com',
  );
  assert.equal(entries.WORKER_CLOUD_RUN_MIN_INSTANCES, '0');
  assert.equal(entries.CLOUD_TASKS_QUEUE_NAME, 'ingestion-worker-queue');
  assert.equal(
    entries.CLOUD_TASKS_INVOKER_SA,
    'cloud-tasks-invoker@nido-api.iam.gserviceaccount.com',
  );
  assert.equal(entries.SUNDAY_SCHEDULER_PAUSED, 'true');
  assert.equal(entries.RUN_MIGRATIONS, 'false');
  assert.equal(entries.DB_MIGRATIONS_RUN, 'false');

  const rendered = renderTerraformVars({
    ...entries,
    SQL_CONNECTION: `${entries.PROJECT_ID}:${entries.REGION}:${entries.SQL_INSTANCE}`,
    TERRAFORM_API_IMAGE: `us-east1-docker.pkg.dev/nido-api/nido-api-repo/nido-api@sha256:${'d'.repeat(64)}`,
  });
  assert.equal(rendered.enable_worker_pipeline, true);
  assert.equal(rendered.worker_service_name, 'nido-ingestion-worker');
  assert.equal(
    rendered.worker_runtime_service_account,
    'nido-api-runtime@nido-api.iam.gserviceaccount.com',
  );
  assert.equal(rendered.worker_min_instances, 0);
  assert.equal(rendered.cloud_tasks_queue_name, 'ingestion-worker-queue');
  assert.equal(
    rendered.cloud_tasks_invoker_sa,
    'cloud-tasks-invoker@nido-api.iam.gserviceaccount.com',
  );
  assert.equal(rendered.runtime_env.INGESTION_ASYNC_DISPATCH_ENABLED, 'true');
  assert.equal(
    rendered.runtime_env.INGESTION_WORKER_URL,
    'https://nido-ingestion-worker-j6rae2qnpa-ue.a.run.app/internal/ingestion/process-job',
  );
  assert.equal(
    rendered.runtime_env.INGESTION_WORKER_AUDIENCE,
    'https://nido-ingestion-worker-j6rae2qnpa-ue.a.run.app',
  );

  const prodWorkflow = readFileSync(
    resolve(repoRoot, '.github/workflows/deploy-prod.yml'),
    'utf8',
  );
  assert(
    prodWorkflow.includes('google_cloud_tasks_queue.ingestion_worker[0]'),
    'deploy-prod.yml must check and import existing ingestion-worker-queue into Terraform state',
  );
  assert(
    prodWorkflow.includes('gcloud tasks queues describe'),
    'deploy-prod.yml must guard queue import with gcloud tasks queues describe',
  );
  assert(
    prodWorkflow.includes('terraform -chdir=terraform import'),
    'deploy-prod.yml must run idempotent terraform import for existing prod queue',
  );
});
