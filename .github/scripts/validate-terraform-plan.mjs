import assert from 'node:assert/strict';
import { isDeepStrictEqual } from 'node:util';
import { fileURLToPath } from 'node:url';
import { resolve } from 'node:path';

const allowedServiceAddresses = new Set([
  'google_cloud_run_v2_service.nido_api',
  'google_cloud_run_v2_service.nido_worker',
  'google_cloud_run_v2_service.nido_worker[0]',
]);

const allowedInfrastructureAddresses = new Set([
  'google_project_service.cloudtasks',
  'google_project_service.cloudtasks[0]',
  'google_cloud_tasks_queue.ingestion_worker',
  'google_cloud_tasks_queue.ingestion_worker[0]',
  'google_cloud_tasks_queue_iam_member.api_enqueuer',
  'google_cloud_tasks_queue_iam_member.api_enqueuer[0]',
  'google_cloud_run_v2_service_iam_member.worker_invoker',
  'google_cloud_run_v2_service_iam_member.worker_invoker[0]',
  'google_service_account_iam_member.worker_tasks_act_as',
  'google_service_account_iam_member.worker_tasks_act_as[0]',
  'google_storage_bucket.ops_artifacts',
  'google_storage_bucket.ops_artifacts[0]',
  'google_storage_bucket_iam_member.ops_artifacts_runtime_object_user',
  'google_storage_bucket_iam_member.ops_artifacts_runtime_object_user[0]',
  'google_storage_bucket_iam_member.ops_artifacts_worker_object_user',
  'google_storage_bucket_iam_member.ops_artifacts_worker_object_user[0]',
  'google_project_service.cloudscheduler',
  'google_project_service.cloudscheduler[0]',
  'google_cloud_scheduler_job.sunday_catalog_intelligence',
  'google_cloud_scheduler_job.sunday_catalog_intelligence[0]',
]);

const approvedWorkerEnvVars = new Set([
  'DEPLOY_ENV',
  'INGESTION_ASYNC_DISPATCH_ENABLED',
  'CLOUD_TASKS_QUEUE_PATH',
  'INGESTION_WORKER_URL',
  'INGESTION_WORKER_AUDIENCE',
  'CLOUD_TASKS_INVOKER_SA',
  'OPS_ARTIFACTS_BUCKET',
  'SCHEDULER_INVOKER_SA',
  'SCHEDULER_OIDC_AUDIENCE',
]);

const serviceAccountEmailRegex =
  /^[a-z0-9-]+@[a-z0-9-]+\.iam\.gserviceaccount\.com$/;

const serviceAccountResourceIdRegex =
  /^projects\/([a-z][a-z0-9-]{4,29})\/serviceAccounts\/([a-z0-9-]+@[a-z0-9-]+\.iam\.gserviceaccount\.com)$/;

const stripIndex = (address) => address.replace(/\[0\]$/, '');

const envValueOf = (service, name) => {
  const envList = service?.template?.[0]?.containers?.[0]?.env;
  if (!Array.isArray(envList)) return undefined;
  return envList.find((entry) => entry?.name === name)?.value;
};

const validateWorkerTasksActAsIam = (after, address, context = {}) => {
  assert(
    after && typeof after === 'object',
    `${address} plan must include planned IAM attributes`,
  );
  assert.equal(
    after.role,
    'roles/iam.serviceAccountUser',
    `${address} must use least-privilege role roles/iam.serviceAccountUser`,
  );
  assert(
    typeof after.member === 'string' &&
      after.member.startsWith('serviceAccount:'),
    `${address} member must be a serviceAccount principal`,
  );
  const memberEmail = after.member.slice('serviceAccount:'.length);
  assert(
    serviceAccountEmailRegex.test(memberEmail),
    `${address} member must be a valid GCP service account principal`,
  );
  if (context.expectedRuntimeSa) {
    assert.equal(
      after.member,
      `serviceAccount:${context.expectedRuntimeSa}`,
      `${address} member must match the configured runtime service account`,
    );
  }
  assert(
    typeof after.service_account_id === 'string',
    `${address} must specify service_account_id`,
  );
  const saMatch = serviceAccountResourceIdRegex.exec(after.service_account_id);
  assert(
    saMatch,
    `${address} service_account_id must match projects/<project>/serviceAccounts/<sa-email>`,
  );
  const [, targetProjectId, targetSaEmail] = saMatch;
  if (context.expectedProjectId) {
    assert.equal(
      targetProjectId,
      context.expectedProjectId,
      `${address} service_account_id project must match the configured project_id`,
    );
  }
  if (context.expectedInvokerSa) {
    assert.equal(
      targetSaEmail,
      context.expectedInvokerSa,
      `${address} service_account_id must target the configured cloud_tasks_invoker_sa`,
    );
  }
};

const validateOpsArtifactsBucket = (after, address) => {
  assert(
    after && typeof after === 'object',
    `${address} plan must include planned bucket attributes`,
  );
  assert.equal(
    after.uniform_bucket_level_access,
    true,
    `${address} must enforce uniform_bucket_level_access = true`,
  );
  assert.equal(
    after.public_access_prevention,
    'enforced',
    `${address} must set public_access_prevention = "enforced"`,
  );
  assert.equal(
    after.force_destroy,
    false,
    `${address} must set force_destroy = false`,
  );
  assert(
    !Array.isArray(after.retention_policy) ||
      after.retention_policy.length === 0,
    `${address} must not configure a retention_policy lock`,
  );
  const rules = Array.isArray(after.lifecycle_rule) ? after.lifecycle_rule : [];
  const has90DayDeleteRule = rules.some((rule) => {
    const actions = Array.isArray(rule?.action) ? rule.action : [];
    const conditions = Array.isArray(rule?.condition) ? rule.condition : [];
    return (
      actions.some((action) => action?.type === 'Delete') &&
      conditions.some((condition) => condition?.age === 90)
    );
  });
  assert(
    has90DayDeleteRule,
    `${address} must include a lifecycle Delete rule with age = 90`,
  );
};

const validateOpsArtifactsBucketIam = (after, address) => {
  assert(
    after && typeof after === 'object',
    `${address} plan must include planned IAM attributes`,
  );
  assert.equal(
    after.role,
    'roles/storage.objectUser',
    `${address} must use least-privilege role roles/storage.objectUser`,
  );
  assert(
    typeof after.member === 'string' &&
      after.member.startsWith('serviceAccount:'),
    `${address} member must be a serviceAccount principal`,
  );
};

const validateSundaySchedulerJob = (after, actions, address) => {
  assert(
    after && typeof after === 'object',
    `${address} plan must include planned scheduler attributes`,
  );
  if (isDeepStrictEqual(actions, ['create'])) {
    assert.equal(
      after.paused,
      true,
      `${address} must be created with paused = true before Stage 3 cutover`,
    );
  }
  assert.equal(
    after.schedule,
    '0 7 * * 0',
    `${address} schedule must be "0 7 * * 0"`,
  );
  assert.equal(
    after.time_zone,
    'America/New_York',
    `${address} time_zone must be "America/New_York"`,
  );
  const target = Array.isArray(after.http_target) ? after.http_target[0] : null;
  assert(target, `${address} must configure http_target`);
  assert.equal(
    target.http_method,
    'POST',
    `${address} http_target must use POST`,
  );
  assert(
    typeof target.uri === 'string' &&
      target.uri.startsWith('https://') &&
      target.uri.endsWith('/api/newsletter/editions/sunday-pack/trigger'),
    `${address} http_target.uri must use https:// and target /api/newsletter/editions/sunday-pack/trigger`,
  );
  const oidcToken = Array.isArray(target.oidc_token)
    ? target.oidc_token[0]
    : null;
  assert(oidcToken, `${address} http_target must configure oidc_token`);
  assert(
    typeof oidcToken.service_account_email === 'string' &&
      serviceAccountEmailRegex.test(oidcToken.service_account_email),
    `${address} oidc_token.service_account_email must be a valid GCP service account`,
  );
  assert(
    typeof oidcToken.audience === 'string' &&
      oidcToken.audience.startsWith('https://'),
    `${address} oidc_token.audience must use https://`,
  );
  const headers = target.headers ?? {};
  for (const headerName of Object.keys(headers)) {
    assert(
      !/^x-(scheduler|internal)-secret$/i.test(headerName),
      `${address} must not send legacy static secret header "${headerName}"`,
    );
  }
};

const imageOf = (service) => service?.template?.[0]?.containers?.[0]?.image;

const withoutReleaseImage = (service) => {
  const copy = structuredClone(service);
  if (copy?.template?.[0]?.containers?.[0]) {
    delete copy.template[0].containers[0].image;
    if (Array.isArray(copy.template[0].containers[0].env)) {
      copy.template[0].containers[0].env =
        copy.template[0].containers[0].env.filter(
          (e) => !approvedWorkerEnvVars.has(e?.name),
        );
    }
  }
  delete copy.labels;
  delete copy.effective_labels;
  delete copy.terraform_labels;
  return copy;
};

const assertNoStartupMigrations = (service) => {
  const envList = service?.template?.[0]?.containers?.[0]?.env;
  if (!Array.isArray(envList)) return;
  const migrationEnv = envList.find((e) => e?.name === 'DB_MIGRATIONS_RUN');
  if (migrationEnv) {
    assert.equal(
      migrationEnv.value,
      'false',
      'Plan must never enable DB_MIGRATIONS_RUN on the API/worker service',
    );
  }
};

export function validateTerraformPlan(plan, expectedImage, options = {}) {
  const allowConfigTransition =
    options.allowConfigTransition ??
    process.env.ALLOW_CONFIG_TRANSITION === 'true';
  const changes = plan?.resource_changes;
  assert(
    Array.isArray(changes) && changes.length >= 1 && changes.length <= 12,
    'Plan must contain between 1 and 12 allowed resources',
  );

  const apiServiceChange = changes.find(
    (c) => c.address === 'google_cloud_run_v2_service.nido_api',
  );
  assert(apiServiceChange, 'Plan must include the nido_api service');

  const workerInvokerChange = changes.find(
    (c) => stripIndex(c.address) === 'google_cloud_run_v2_service_iam_member.worker_invoker',
  );
  const workerInvokerMember = workerInvokerChange?.change?.after?.member;
  const workerInvokerSaFromMember =
    typeof workerInvokerMember === 'string' &&
    workerInvokerMember.startsWith('serviceAccount:')
      ? workerInvokerMember.slice('serviceAccount:'.length)
      : undefined;

  const actAsContext = {
    expectedProjectId:
      options.expectedProjectId ??
      plan?.variables?.project_id?.value ??
      apiServiceChange?.change?.after?.project,
    expectedRuntimeSa:
      options.expectedRuntimeSa ??
      plan?.variables?.runtime_service_account?.value ??
      apiServiceChange?.change?.after?.template?.[0]?.service_account,
    expectedInvokerSa:
      options.expectedInvokerSa ??
      plan?.variables?.cloud_tasks_invoker_sa?.value ??
      envValueOf(apiServiceChange?.change?.after, 'CLOUD_TASKS_INVOKER_SA') ??
      workerInvokerSaFromMember,
  };

  for (const { address, change } of changes) {
    assert(
      !change?.actions?.includes('delete'),
      `Plan must not delete resources: ${address}`,
    );

    if (allowedServiceAddresses.has(address)) {
      if (address === 'google_cloud_run_v2_service.nido_api') {
        assert(
          isDeepStrictEqual(change?.actions, ['no-op']) ||
            isDeepStrictEqual(change?.actions, ['update']),
          'API service plan must be a no-op or an image-only update',
        );
        assert.equal(
          imageOf(change.after),
          expectedImage,
          'Planned API service image differs from the built digest',
        );
        assertNoStartupMigrations(change.after);
        if (isDeepStrictEqual(change.actions, ['update'])) {
          assert(
            imageOf(change.before),
            'Prior API service image is missing from the plan',
          );
          if (!allowConfigTransition) {
            assert(
              isDeepStrictEqual(
                withoutReleaseImage(change.before),
                withoutReleaseImage(change.after),
              ),
              'Plan changes API service Cloud Run settings besides the release image',
            );
          }
        }
      } else {
        // Worker service (nido_worker or nido_worker[0])
        assert(
          isDeepStrictEqual(change?.actions, ['no-op']) ||
            isDeepStrictEqual(change?.actions, ['update']) ||
            isDeepStrictEqual(change?.actions, ['create']),
          'Worker service plan must be a create, no-op, or update',
        );
        assert.equal(
          imageOf(change.after),
          expectedImage,
          'Planned worker service image differs from the built digest',
        );
        assertNoStartupMigrations(change.after);
        if (isDeepStrictEqual(change.actions, ['update'])) {
          assert(
            imageOf(change.before),
            'Prior worker service image is missing from the plan',
          );
          if (!allowConfigTransition) {
            assert(
              isDeepStrictEqual(
                withoutReleaseImage(change.before),
                withoutReleaseImage(change.after),
              ),
              'Plan changes worker service Cloud Run settings besides the release image',
            );
          }
        }
      }
    } else if (allowedInfrastructureAddresses.has(address)) {
      assert(
        isDeepStrictEqual(change?.actions, ['create']) ||
          isDeepStrictEqual(change?.actions, ['no-op']) ||
          isDeepStrictEqual(change?.actions, ['update']),
        `Infrastructure plan for ${address} must be create, no-op, or update`,
      );
      const baseAddress = stripIndex(address);
      if (baseAddress === 'google_storage_bucket.ops_artifacts') {
        validateOpsArtifactsBucket(change?.after, address);
      } else if (
        baseAddress ===
          'google_storage_bucket_iam_member.ops_artifacts_runtime_object_user' ||
        baseAddress ===
          'google_storage_bucket_iam_member.ops_artifacts_worker_object_user'
      ) {
        validateOpsArtifactsBucketIam(change?.after, address);
      } else if (
        baseAddress === 'google_service_account_iam_member.worker_tasks_act_as'
      ) {
        validateWorkerTasksActAsIam(change?.after, address, actAsContext);
      } else if (
        baseAddress === 'google_cloud_scheduler_job.sunday_catalog_intelligence'
      ) {
        validateSundaySchedulerJob(change?.after, change?.actions, address);
      }
    } else {
      assert.fail(`Plan contains an unauthorized resource: ${address}`);
    }
  }
}

if (
  process.argv[1] &&
  resolve(process.argv[1]) === fileURLToPath(import.meta.url)
) {
  const expectedImage = process.argv[2];
  if (!expectedImage) throw new Error('Expected the built image digest');

  let input = '';
  for await (const chunk of process.stdin) input += chunk;
  validateTerraformPlan(JSON.parse(input), expectedImage);
}
