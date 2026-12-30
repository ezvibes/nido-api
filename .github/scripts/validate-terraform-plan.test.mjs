import assert from 'node:assert/strict';
import test from 'node:test';
import { validateTerraformPlan } from './validate-terraform-plan.mjs';

const oldImage = `repo/nido-api@sha256:${'a'.repeat(64)}`;
const newImage = `repo/nido-api@sha256:${'b'.repeat(64)}`;
const service = (image, ingress = 'INGRESS_TRAFFIC_ALL', extraEnv = []) => ({
  ingress,
  template: [
    {
      containers: [
        {
          image,
          env: [{ name: 'DB_MIGRATIONS_RUN', value: 'false' }, ...extraEnv],
        },
      ],
    },
  ],
});
const plan = (before, after, actions = ['update']) => ({
  resource_changes: [
    {
      address: 'google_cloud_run_v2_service.nido_api',
      change: { actions, before, after },
    },
  ],
});

test('accepts the built digest as the only service change or a no-op', () => {
  assert.doesNotThrow(() =>
    validateTerraformPlan(plan(service(oldImage), service(newImage)), newImage),
  );
  assert.doesNotThrow(() =>
    validateTerraformPlan(
      plan(service(newImage), service(newImage), ['no-op']),
      newImage,
    ),
  );
  assert.doesNotThrow(() => {
    const multiPlan = {
      resource_changes: [
        {
          address: 'google_cloud_run_v2_service.nido_api',
          change: {
            actions: ['update'],
            before: service(oldImage),
            after: service(newImage),
          },
        },
        {
          address: 'google_cloud_run_v2_service.nido_worker[0]',
          change: {
            actions: ['update'],
            before: service(oldImage),
            after: service(newImage),
          },
        },
      ],
    };
    validateTerraformPlan(multiPlan, newImage);
  });
  assert.doesNotThrow(() => {
    const before = service(oldImage);
    const after = {
      ...service(newImage),
      labels: { app: 'nido', environment: 'dev' },
      effective_labels: { app: 'nido', environment: 'dev' },
      terraform_labels: { app: 'nido' },
    };
    validateTerraformPlan(plan(before, after), newImage);
  });
  assert.doesNotThrow(() => {
    const vpcAccess = [
      {
        egress: 'PRIVATE_RANGES_ONLY',
        network_interfaces: [{ network: 'default', subnetwork: 'default' }],
      },
    ];
    const before = {
      ...service(oldImage),
      template: [{ ...service(oldImage).template[0], vpc_access: vpcAccess }],
    };
    const after = {
      ...service(newImage),
      template: [{ ...service(newImage).template[0], vpc_access: vpcAccess }],
    };
    validateTerraformPlan(plan(before, after), newImage);
  });
});

test('accepts initial provisioning of worker pipeline resources alongside API service image update and worker env vars', () => {
  const workerEnv = [
    { name: 'INGESTION_ASYNC_DISPATCH_ENABLED', value: 'true' },
    {
      name: 'CLOUD_TASKS_QUEUE_PATH',
      value: 'projects/p/locations/l/queues/q',
    },
    { name: 'INGESTION_WORKER_URL', value: 'https://worker' },
    { name: 'INGESTION_WORKER_AUDIENCE', value: 'https://worker' },
    { name: 'CLOUD_TASKS_INVOKER_SA', value: 'sa@p.iam.gserviceaccount.com' },
  ];

  const initialBootstrapPlan = {
    resource_changes: [
      {
        address: 'google_cloud_run_v2_service.nido_api',
        change: {
          actions: ['update'],
          before: service(oldImage),
          after: service(newImage, 'INGRESS_TRAFFIC_ALL', workerEnv),
        },
      },
      {
        address: 'google_project_service.cloudtasks[0]',
        change: { actions: ['create'] },
      },
      {
        address: 'google_cloud_tasks_queue.ingestion_worker[0]',
        change: { actions: ['create'] },
      },
      {
        address: 'google_cloud_tasks_queue_iam_member.api_enqueuer[0]',
        change: { actions: ['create'] },
      },
      {
        address: 'google_cloud_run_v2_service.nido_worker[0]',
        change: {
          actions: ['create'],
          before: null,
          after: service(newImage, 'INGRESS_TRAFFIC_ALL', workerEnv),
        },
      },
      {
        address: 'google_cloud_run_v2_service_iam_member.worker_invoker[0]',
        change: { actions: ['create'] },
      },
    ],
  };

  assert.doesNotThrow(() =>
    validateTerraformPlan(initialBootstrapPlan, newImage),
  );
});

test('rejects configuration drift, unexpected resources, and unauthorized env vars', () => {
  assert.throws(() =>
    validateTerraformPlan(
      plan(
        service(oldImage),
        service(newImage, 'INGRESS_TRAFFIC_INTERNAL_ONLY'),
      ),
      newImage,
    ),
  );
  assert.throws(() =>
    validateTerraformPlan(plan(service(oldImage), service(oldImage)), newImage),
  );
  assert.throws(() =>
    validateTerraformPlan(
      plan(service(oldImage), service(newImage), ['delete', 'create']),
      newImage,
    ),
  );
  assert.throws(() => {
    const before = service(oldImage);
    const after = service(newImage, 'INGRESS_TRAFFIC_ALL', [
      { name: 'UNAUTHORIZED_CUSTOM_VAR', value: 'attack' },
    ]);
    validateTerraformPlan(plan(before, after), newImage);
  }, /Plan changes API service Cloud Run settings besides the release image/);
  assert.throws(() => {
    const before = service(oldImage);
    const after = {
      ...service(newImage),
      template: [
        {
          ...service(newImage).template[0],
          vpc_access: [
            {
              egress: 'PRIVATE_RANGES_ONLY',
              network_interfaces: [
                { network: 'default', subnetwork: 'default' },
              ],
            },
          ],
        },
      ],
    };
    validateTerraformPlan(plan(before, after), newImage);
  });
  assert.throws(
    () => validateTerraformPlan({ resource_changes: [] }, newImage),
    /Plan must contain between 1 and 12 allowed resources/,
  );
  assert.throws(
    () =>
      validateTerraformPlan(
        {
          resource_changes: [
            {
              address: 'google_cloud_tasks_queue.ingestion_worker[0]',
              change: { actions: ['create'] },
            },
          ],
        },
        newImage,
      ),
    /Plan must include the nido_api service/,
  );
  assert.throws(
    () =>
      validateTerraformPlan(
        {
          resource_changes: [
            ...plan(service(oldImage), service(newImage)).resource_changes,
            {
              address: 'google_storage_bucket.state',
              change: { actions: ['create'] },
            },
          ],
        },
        newImage,
      ),
    /Plan contains an unauthorized resource: google_storage_bucket.state/,
  );
  assert.throws(
    () =>
      validateTerraformPlan(
        {
          resource_changes: [
            ...plan(service(oldImage), service(newImage)).resource_changes,
            {
              address: 'google_cloud_tasks_queue.ingestion_worker[0]',
              change: { actions: ['delete'] },
            },
          ],
        },
        newImage,
      ),
    /Plan must not delete resources/,
  );
  assert.throws(
    () =>
      validateTerraformPlan(
        {
          resource_changes: [
            ...plan(service(oldImage), service(newImage)).resource_changes,
            {
              address: 'google_cloud_run_v2_service.nido_worker[0]',
              change: {
                actions: ['create'],
                after: service(oldImage), // wrong digest
              },
            },
          ],
        },
        newImage,
      ),
    /Planned worker service image differs from the built digest/,
  );
});

test('allows approved config transitions only when allowConfigTransition is true', () => {
  const configBefore = service(oldImage, 'INGRESS_TRAFFIC_ALL', [
    { name: 'SWAGGER_ENABLED', value: 'true' },
  ]);
  const configAfter = service(newImage, 'INGRESS_TRAFFIC_ALL', [
    { name: 'SWAGGER_ENABLED', value: 'false' },
    { name: 'DB_POOL_MAX', value: '5' },
  ]);

  // Routine push (default) must reject env/config changes.
  assert.throws(
    () => validateTerraformPlan(plan(configBefore, configAfter), newImage),
    /Plan changes API service Cloud Run settings besides the release image/,
  );

  // Explicit config transition accepts env/config/SQL updates with matching digest.
  assert.doesNotThrow(() =>
    validateTerraformPlan(plan(configBefore, configAfter), newImage, {
      allowConfigTransition: true,
    }),
  );

  // Explicit config transition still rejects startup migrations, deletions, and wrong digest.
  const badMigrationAfter = {
    ...service(newImage),
    template: [
      {
        containers: [
          {
            image: newImage,
            env: [{ name: 'DB_MIGRATIONS_RUN', value: 'true' }],
          },
        ],
      },
    ],
  };
  assert.throws(
    () =>
      validateTerraformPlan(plan(configBefore, badMigrationAfter), newImage, {
        allowConfigTransition: true,
      }),
    /DB_MIGRATIONS_RUN/,
  );
  assert.throws(
    () =>
      validateTerraformPlan(plan(configBefore, service(oldImage)), newImage, {
        allowConfigTransition: true,
      }),
    /Planned API service image differs from the built digest/,
  );
});

test('accepts valid OPS-6 private bucket, least-privilege IAM, paused Sunday OIDC scheduler, and 3 OPS-6 env vars', () => {
  const ops6Env = [
    { name: 'OPS_ARTIFACTS_BUCKET', value: 'nido-api-9ed65-ops-artifacts-dev' },
    {
      name: 'SCHEDULER_INVOKER_SA',
      value: 'cloud-tasks-invoker@nido-api-9ed65.iam.gserviceaccount.com',
    },
    {
      name: 'SCHEDULER_OIDC_AUDIENCE',
      value: 'https://nido-api-6aeoepqmkq-ue.a.run.app',
    },
  ];

  const validBucketAfter = {
    name: 'nido-api-9ed65-ops-artifacts-dev',
    uniform_bucket_level_access: true,
    public_access_prevention: 'enforced',
    force_destroy: false,
    retention_policy: [],
    lifecycle_rule: [
      {
        action: [{ type: 'Delete' }],
        condition: [{ age: 90 }],
      },
    ],
  };

  const validIamAfter = {
    bucket: 'nido-api-9ed65-ops-artifacts-dev',
    role: 'roles/storage.objectUser',
    member:
      'serviceAccount:nido-api-runtime@nido-api-9ed65.iam.gserviceaccount.com',
  };

  const validSchedulerAfter = {
    name: 'nido-sunday-catalog-intelligence',
    schedule: '0 7 * * 0',
    time_zone: 'America/New_York',
    paused: true,
    http_target: [
      {
        http_method: 'POST',
        uri: 'https://nido-api-6aeoepqmkq-ue.a.run.app/api/newsletter/editions/sunday-pack/trigger',
        headers: { 'Content-Type': 'application/json' },
        oidc_token: [
          {
            service_account_email:
              'cloud-tasks-invoker@nido-api-9ed65.iam.gserviceaccount.com',
            audience: 'https://nido-api-6aeoepqmkq-ue.a.run.app',
          },
        ],
      },
    ],
  };

  const ops6Plan = {
    resource_changes: [
      {
        address: 'google_cloud_run_v2_service.nido_api',
        change: {
          actions: ['update'],
          before: service(oldImage),
          after: service(newImage, 'INGRESS_TRAFFIC_ALL', ops6Env),
        },
      },
      {
        address: 'google_cloud_run_v2_service.nido_worker[0]',
        change: {
          actions: ['update'],
          before: service(oldImage),
          after: service(newImage, 'INGRESS_TRAFFIC_ALL', ops6Env),
        },
      },
      {
        address: 'google_storage_bucket.ops_artifacts[0]',
        change: { actions: ['create'], before: null, after: validBucketAfter },
      },
      {
        address:
          'google_storage_bucket_iam_member.ops_artifacts_runtime_object_user[0]',
        change: { actions: ['create'], before: null, after: validIamAfter },
      },
      {
        address: 'google_project_service.cloudscheduler[0]',
        change: { actions: ['create'], before: null, after: {} },
      },
      {
        address: 'google_cloud_scheduler_job.sunday_catalog_intelligence[0]',
        change: {
          actions: ['create'],
          before: null,
          after: validSchedulerAfter,
        },
      },
    ],
  };

  assert.doesNotThrow(() => validateTerraformPlan(ops6Plan, newImage));

  // Rejects destructive delete action on OPS-6 resource
  assert.throws(
    () =>
      validateTerraformPlan(
        {
          resource_changes: [
            ...plan(service(oldImage), service(newImage)).resource_changes,
            {
              address: 'google_storage_bucket.ops_artifacts[0]',
              change: {
                actions: ['delete'],
                before: validBucketAfter,
                after: null,
              },
            },
          ],
        },
        newImage,
      ),
    /Plan must not delete resources/,
  );

  // Rejects public bucket / weak bucket settings / retention lock
  for (const badBucket of [
    { ...validBucketAfter, public_access_prevention: 'inherited' },
    { ...validBucketAfter, uniform_bucket_level_access: false },
    { ...validBucketAfter, force_destroy: true },
    { ...validBucketAfter, retention_policy: [{ retention_period: 86400 }] },
    { ...validBucketAfter, lifecycle_rule: [] },
  ]) {
    assert.throws(() =>
      validateTerraformPlan(
        {
          resource_changes: [
            ...plan(service(oldImage), service(newImage)).resource_changes,
            {
              address: 'google_storage_bucket.ops_artifacts[0]',
              change: { actions: ['create'], before: null, after: badBucket },
            },
          ],
        },
        newImage,
      ),
    );
  }

  // Rejects broad IAM or public member
  for (const badIam of [
    { ...validIamAfter, role: 'roles/storage.admin' },
    { ...validIamAfter, member: 'allUsers' },
    { ...validIamAfter, member: 'allAuthenticatedUsers' },
  ]) {
    assert.throws(() =>
      validateTerraformPlan(
        {
          resource_changes: [
            ...plan(service(oldImage), service(newImage)).resource_changes,
            {
              address:
                'google_storage_bucket_iam_member.ops_artifacts_runtime_object_user[0]',
              change: { actions: ['create'], before: null, after: badIam },
            },
          ],
        },
        newImage,
      ),
    );
  }

  // Rejects scheduler with wrong schedule, bad target URI, paused=false on create, missing OIDC, or static secret header
  for (const badScheduler of [
    { ...validSchedulerAfter, schedule: '0 9 * * 2' },
    { ...validSchedulerAfter, paused: false },
    {
      ...validSchedulerAfter,
      http_target: [
        {
          ...validSchedulerAfter.http_target[0],
          uri: 'https://attacker.example.com/steal-oidc',
        },
      ],
    },
    {
      ...validSchedulerAfter,
      http_target: [
        {
          ...validSchedulerAfter.http_target[0],
          uri: 'http://nido-api-6aeoepqmkq-ue.a.run.app/api/newsletter/editions/sunday-pack/trigger',
        },
      ],
    },
    {
      ...validSchedulerAfter,
      http_target: [
        {
          ...validSchedulerAfter.http_target[0],
          oidc_token: [],
        },
      ],
    },
    {
      ...validSchedulerAfter,
      http_target: [
        {
          ...validSchedulerAfter.http_target[0],
          headers: {
            'Content-Type': 'application/json',
            'X-Scheduler-Secret': 'leaked',
          },
        },
      ],
    },
  ]) {
    assert.throws(() =>
      validateTerraformPlan(
        {
          resource_changes: [
            ...plan(service(oldImage), service(newImage)).resource_changes,
            {
              address:
                'google_cloud_scheduler_job.sunday_catalog_intelligence[0]',
              change: {
                actions: ['create'],
                before: null,
                after: badScheduler,
              },
            },
          ],
        },
        newImage,
      ),
    );
  }

  // Allows paused: false on ['update'] (Stage 3 cutover)
  assert.doesNotThrow(() =>
    validateTerraformPlan(
      {
        resource_changes: [
          ...plan(service(oldImage), service(newImage)).resource_changes,
          {
            address:
              'google_cloud_scheduler_job.sunday_catalog_intelligence[0]',
            change: {
              actions: ['update'],
              before: validSchedulerAfter,
              after: { ...validSchedulerAfter, paused: false },
            },
          },
        ],
      },
      newImage,
    ),
  );

  // Rejects unrelated Cloud Run settings drift even alongside OPS-6 env vars
  assert.throws(
    () =>
      validateTerraformPlan(
        {
          resource_changes: [
            {
              address: 'google_cloud_run_v2_service.nido_api',
              change: {
                actions: ['update'],
                before: service(oldImage),
                after: {
                  ...service(newImage, 'INGRESS_TRAFFIC_ALL', ops6Env),
                  template: [
                    {
                      ...service(newImage, 'INGRESS_TRAFFIC_ALL', ops6Env)
                        .template[0],
                      resources: { limits: { memory: '4Gi' } },
                    },
                  ],
                },
              },
            },
          ],
        },
        newImage,
      ),
    /Plan changes API service Cloud Run settings besides the release image/,
  );
});

test('accepts DEPLOY_ENV addition on Cloud Run service alongside image update (#279)', () => {
  assert.doesNotThrow(() =>
    validateTerraformPlan(
      plan(
        service(oldImage),
        service(newImage, 'INGRESS_TRAFFIC_ALL', [
          { name: 'DEPLOY_ENV', value: 'dev' },
        ]),
      ),
      newImage,
    ),
  );
});

test('accepts prod OPS-6 plan (private prod bucket, bucket-scoped objectUser, paused Sunday OIDC scheduler) and rejects unsafe mutations (#260, #245)', () => {
  const prodOps6Env = [
    { name: 'OPS_ARTIFACTS_BUCKET', value: 'nido-api-ops-artifacts-prod' },
    {
      name: 'SCHEDULER_INVOKER_SA',
      value: 'cloud-tasks-invoker@nido-api.iam.gserviceaccount.com',
    },
    {
      name: 'SCHEDULER_OIDC_AUDIENCE',
      value: 'https://nido-api-j6rae2qnpa-ue.a.run.app',
    },
  ];

  const prodBucketAfter = {
    name: 'nido-api-ops-artifacts-prod',
    location: 'us-east1',
    uniform_bucket_level_access: true,
    public_access_prevention: 'enforced',
    force_destroy: false,
    versioning: [{ enabled: false }],
    retention_policy: [],
    lifecycle_rule: [
      {
        action: [{ type: 'Delete' }],
        condition: [{ age: 90 }],
      },
    ],
  };

  const prodIamAfter = {
    bucket: 'nido-api-ops-artifacts-prod',
    role: 'roles/storage.objectUser',
    member: 'serviceAccount:nido-api-runtime@nido-api.iam.gserviceaccount.com',
  };

  const prodSchedulerAfter = {
    name: 'nido-sunday-catalog-intelligence',
    schedule: '0 7 * * 0',
    time_zone: 'America/New_York',
    paused: true,
    http_target: [
      {
        http_method: 'POST',
        uri: 'https://nido-api-j6rae2qnpa-ue.a.run.app/api/newsletter/editions/sunday-pack/trigger',
        headers: { 'Content-Type': 'application/json' },
        oidc_token: [
          {
            service_account_email:
              'cloud-tasks-invoker@nido-api.iam.gserviceaccount.com',
            audience: 'https://nido-api-j6rae2qnpa-ue.a.run.app',
          },
        ],
      },
    ],
  };

  const prodOps6Plan = {
    resource_changes: [
      {
        address: 'google_cloud_run_v2_service.nido_api',
        change: {
          actions: ['update'],
          before: service(oldImage),
          after: service(newImage, 'INGRESS_TRAFFIC_ALL', prodOps6Env),
        },
      },
      {
        address: 'google_storage_bucket.ops_artifacts[0]',
        change: { actions: ['create'], before: null, after: prodBucketAfter },
      },
      {
        address:
          'google_storage_bucket_iam_member.ops_artifacts_runtime_object_user[0]',
        change: { actions: ['create'], before: null, after: prodIamAfter },
      },
      {
        address: 'google_project_service.cloudscheduler[0]',
        change: { actions: ['create'], before: null, after: {} },
      },
      {
        address: 'google_cloud_scheduler_job.sunday_catalog_intelligence[0]',
        change: {
          actions: ['create'],
          before: null,
          after: prodSchedulerAfter,
        },
      },
    ],
  };

  assert.doesNotThrow(() => validateTerraformPlan(prodOps6Plan, newImage));

  // Rejects armed (paused=false) initial prod scheduler
  assert.throws(
    () =>
      validateTerraformPlan(
        {
          resource_changes: [
            ...prodOps6Plan.resource_changes.slice(0, 4),
            {
              address:
                'google_cloud_scheduler_job.sunday_catalog_intelligence[0]',
              change: {
                actions: ['create'],
                before: null,
                after: { ...prodSchedulerAfter, paused: false },
              },
            },
          ],
        },
        newImage,
      ),
    /must be created with paused = true/,
  );

  // Rejects public bucket or broad IAM on prod bucket
  assert.throws(
    () =>
      validateTerraformPlan(
        {
          resource_changes: [
            prodOps6Plan.resource_changes[0],
            {
              address: 'google_storage_bucket.ops_artifacts[0]',
              change: {
                actions: ['create'],
                before: null,
                after: {
                  ...prodBucketAfter,
                  public_access_prevention: 'inherited',
                },
              },
            },
          ],
        },
        newImage,
      ),
    /public_access_prevention = "enforced"/,
  );

  assert.throws(
    () =>
      validateTerraformPlan(
        {
          resource_changes: [
            prodOps6Plan.resource_changes[0],
            {
              address:
                'google_storage_bucket_iam_member.ops_artifacts_runtime_object_user[0]',
              change: {
                actions: ['create'],
                before: null,
                after: { ...prodIamAfter, role: 'roles/storage.admin' },
              },
            },
          ],
        },
        newImage,
      ),
    /roles\/storage\.objectUser/,
  );

  // Rejects destructive delete action or unexpected prod drift
  assert.throws(
    () =>
      validateTerraformPlan(
        {
          resource_changes: [
            prodOps6Plan.resource_changes[0],
            {
              address:
                'google_cloud_scheduler_job.sunday_catalog_intelligence[0]',
              change: {
                actions: ['delete'],
                before: prodSchedulerAfter,
                after: null,
              },
            },
          ],
        },
        newImage,
      ),
    /Plan must not delete resources/,
  );
});

test('accepts OPS-7.2 Stage A prod plan (worker create + imported queue update + IAM + existing OPS-6 no-ops) without allowConfigTransition (#260, #288)', () => {
  const prodStageAEnv = [
    { name: 'INGESTION_ASYNC_DISPATCH_ENABLED', value: 'false' },
    {
      name: 'CLOUD_TASKS_QUEUE_PATH',
      value:
        'projects/nido-api/locations/us-east1/queues/ingestion-worker-queue',
    },
    { name: 'INGESTION_WORKER_URL', value: '' },
    { name: 'INGESTION_WORKER_AUDIENCE', value: '' },
    {
      name: 'CLOUD_TASKS_INVOKER_SA',
      value: 'cloud-tasks-invoker@nido-api.iam.gserviceaccount.com',
    },
    { name: 'OPS_ARTIFACTS_BUCKET', value: 'nido-api-ops-artifacts-prod' },
    {
      name: 'SCHEDULER_INVOKER_SA',
      value: 'cloud-tasks-invoker@nido-api.iam.gserviceaccount.com',
    },
    {
      name: 'SCHEDULER_OIDC_AUDIENCE',
      value: 'https://nido-api-j6rae2qnpa-ue.a.run.app',
    },
  ];

  const prodBucketAfter = {
    name: 'nido-api-ops-artifacts-prod',
    uniform_bucket_level_access: true,
    public_access_prevention: 'enforced',
    force_destroy: false,
    retention_policy: [],
    lifecycle_rule: [
      {
        action: [{ type: 'Delete' }],
        condition: [{ age: 90 }],
      },
    ],
  };

  const prodIamAfter = {
    bucket: 'nido-api-ops-artifacts-prod',
    role: 'roles/storage.objectUser',
    member: 'serviceAccount:nido-api-runtime@nido-api.iam.gserviceaccount.com',
  };

  const prodSchedulerAfter = {
    name: 'nido-sunday-catalog-intelligence',
    schedule: '0 7 * * 0',
    time_zone: 'America/New_York',
    paused: true,
    http_target: [
      {
        http_method: 'POST',
        uri: 'https://nido-api-j6rae2qnpa-ue.a.run.app/api/newsletter/editions/sunday-pack/trigger',
        headers: { 'Content-Type': 'application/json' },
        oidc_token: [
          {
            service_account_email:
              'cloud-tasks-invoker@nido-api.iam.gserviceaccount.com',
            audience: 'https://nido-api-j6rae2qnpa-ue.a.run.app',
          },
        ],
      },
    ],
  };

  const stageAPlan = {
    resource_changes: [
      {
        address: 'google_cloud_run_v2_service.nido_api',
        change: {
          actions: ['update'],
          before: service(oldImage, 'INGRESS_TRAFFIC_ALL', prodStageAEnv),
          after: service(newImage, 'INGRESS_TRAFFIC_ALL', prodStageAEnv),
        },
      },
      {
        address: 'google_project_service.cloudtasks[0]',
        change: { actions: ['create'], before: null, after: {} },
      },
      {
        address: 'google_cloud_tasks_queue.ingestion_worker[0]',
        change: { actions: ['update'], before: {}, after: {} },
      },
      {
        address: 'google_cloud_tasks_queue_iam_member.api_enqueuer[0]',
        change: { actions: ['create'], before: null, after: {} },
      },
      {
        address: 'google_cloud_run_v2_service.nido_worker[0]',
        change: {
          actions: ['create'],
          before: null,
          after: service(newImage, 'INGRESS_TRAFFIC_ALL', prodStageAEnv),
        },
      },
      {
        address: 'google_cloud_run_v2_service_iam_member.worker_invoker[0]',
        change: { actions: ['create'], before: null, after: {} },
      },
      {
        address: 'google_storage_bucket.ops_artifacts[0]',
        change: {
          actions: ['no-op'],
          before: prodBucketAfter,
          after: prodBucketAfter,
        },
      },
      {
        address:
          'google_storage_bucket_iam_member.ops_artifacts_runtime_object_user[0]',
        change: {
          actions: ['no-op'],
          before: prodIamAfter,
          after: prodIamAfter,
        },
      },
      {
        address: 'google_project_service.cloudscheduler[0]',
        change: { actions: ['no-op'], before: {}, after: {} },
      },
      {
        address: 'google_cloud_scheduler_job.sunday_catalog_intelligence[0]',
        change: {
          actions: ['no-op'],
          before: prodSchedulerAfter,
          after: prodSchedulerAfter,
        },
      },
    ],
  };

  assert.doesNotThrow(() => validateTerraformPlan(stageAPlan, newImage));

  // Rejects Stage A plan if worker service uses mismatched digest
  assert.throws(
    () =>
      validateTerraformPlan(
        {
          resource_changes: stageAPlan.resource_changes.map((rc) =>
            rc.address === 'google_cloud_run_v2_service.nido_worker[0]'
              ? {
                  ...rc,
                  change: {
                    ...rc.change,
                    after: service(
                      oldImage,
                      'INGRESS_TRAFFIC_ALL',
                      prodStageAEnv,
                    ),
                  },
                }
              : rc,
          ),
        },
        newImage,
      ),
    /Planned worker service image differs from the built digest/,
  );
});

test('accepts OPS-7.2 Stage B prod plan (activating INGESTION_ASYNC_DISPATCH_ENABLED, INGESTION_WORKER_URL, and INGESTION_WORKER_AUDIENCE) without allowConfigTransition (#260, #288)', () => {
  const prodStageAEnv = [
    { name: 'INGESTION_ASYNC_DISPATCH_ENABLED', value: 'false' },
    {
      name: 'CLOUD_TASKS_QUEUE_PATH',
      value:
        'projects/nido-api/locations/us-east1/queues/ingestion-worker-queue',
    },
    { name: 'INGESTION_WORKER_URL', value: '' },
    { name: 'INGESTION_WORKER_AUDIENCE', value: '' },
    {
      name: 'CLOUD_TASKS_INVOKER_SA',
      value: 'cloud-tasks-invoker@nido-api.iam.gserviceaccount.com',
    },
    { name: 'OPS_ARTIFACTS_BUCKET', value: 'nido-api-ops-artifacts-prod' },
    {
      name: 'SCHEDULER_INVOKER_SA',
      value: 'cloud-tasks-invoker@nido-api.iam.gserviceaccount.com',
    },
    {
      name: 'SCHEDULER_OIDC_AUDIENCE',
      value: 'https://nido-api-j6rae2qnpa-ue.a.run.app',
    },
  ];

  const prodStageBEnv = [
    { name: 'INGESTION_ASYNC_DISPATCH_ENABLED', value: 'true' },
    {
      name: 'CLOUD_TASKS_QUEUE_PATH',
      value:
        'projects/nido-api/locations/us-east1/queues/ingestion-worker-queue',
    },
    {
      name: 'INGESTION_WORKER_URL',
      value:
        'https://nido-ingestion-worker-j6rae2qnpa-ue.a.run.app/internal/ingestion/process-job',
    },
    {
      name: 'INGESTION_WORKER_AUDIENCE',
      value: 'https://nido-ingestion-worker-j6rae2qnpa-ue.a.run.app',
    },
    {
      name: 'CLOUD_TASKS_INVOKER_SA',
      value: 'cloud-tasks-invoker@nido-api.iam.gserviceaccount.com',
    },
    { name: 'OPS_ARTIFACTS_BUCKET', value: 'nido-api-ops-artifacts-prod' },
    {
      name: 'SCHEDULER_INVOKER_SA',
      value: 'cloud-tasks-invoker@nido-api.iam.gserviceaccount.com',
    },
    {
      name: 'SCHEDULER_OIDC_AUDIENCE',
      value: 'https://nido-api-j6rae2qnpa-ue.a.run.app',
    },
  ];

  const stageBPlan = {
    resource_changes: [
      {
        address: 'google_cloud_run_v2_service.nido_api',
        change: {
          actions: ['update'],
          before: service(oldImage, 'INGRESS_TRAFFIC_ALL', prodStageAEnv),
          after: service(newImage, 'INGRESS_TRAFFIC_ALL', prodStageBEnv),
        },
      },
      {
        address: 'google_cloud_run_v2_service.nido_worker[0]',
        change: {
          actions: ['update'],
          before: service(oldImage, 'INGRESS_TRAFFIC_ALL', prodStageAEnv),
          after: service(newImage, 'INGRESS_TRAFFIC_ALL', prodStageBEnv),
        },
      },
    ],
  };

  assert.doesNotThrow(() => validateTerraformPlan(stageBPlan, newImage));

  // Still rejects unrelated unapproved env drift on nido_api when allowConfigTransition is false
  assert.throws(
    () =>
      validateTerraformPlan(
        {
          resource_changes: [
            {
              address: 'google_cloud_run_v2_service.nido_api',
              change: {
                actions: ['update'],
                before: service(oldImage, 'INGRESS_TRAFFIC_ALL', prodStageAEnv),
                after: service(newImage, 'INGRESS_TRAFFIC_ALL', [
                  ...prodStageBEnv,
                  { name: 'UNAPPROVED_DRIFT_VAR', value: 'true' },
                ]),
              },
            },
          ],
        },
        newImage,
      ),
    /Plan changes API service Cloud Run settings besides the release image/,
  );
});

test('accepts narrow worker_tasks_act_as[0] IAM binding and rejects wrong role, broad/mismatched member, wrong target SA, or delete (#260, #288)', () => {
  const prodRuntimeSa = 'nido-api-runtime@nido-api.iam.gserviceaccount.com';
  const prodInvokerSa = 'cloud-tasks-invoker@nido-api.iam.gserviceaccount.com';
  const prodApiService = (image) => ({
    project: 'nido-api',
    ingress: 'INGRESS_TRAFFIC_ALL',
    template: [
      {
        service_account: prodRuntimeSa,
        containers: [
          {
            image,
            env: [
              { name: 'DB_MIGRATIONS_RUN', value: 'false' },
              { name: 'CLOUD_TASKS_INVOKER_SA', value: prodInvokerSa },
            ],
          },
        ],
      },
    ],
  });

  const validActAsAfter = {
    service_account_id: `projects/nido-api/serviceAccounts/${prodInvokerSa}`,
    role: 'roles/iam.serviceAccountUser',
    member: `serviceAccount:${prodRuntimeSa}`,
  };

  const makeActAsPlan = (actAsChange, extraVariables = {}) => ({
    variables: {
      project_id: { value: 'nido-api' },
      runtime_service_account: { value: prodRuntimeSa },
      cloud_tasks_invoker_sa: { value: prodInvokerSa },
      ...extraVariables,
    },
    resource_changes: [
      {
        address: 'google_cloud_run_v2_service.nido_api',
        change: {
          actions: ['update'],
          before: prodApiService(oldImage),
          after: prodApiService(newImage),
        },
      },
      {
        address: 'google_service_account_iam_member.worker_tasks_act_as[0]',
        change: actAsChange,
      },
    ],
  });

  // Accepts create and no-op with exact least-privilege actAs binding
  assert.doesNotThrow(() =>
    validateTerraformPlan(
      makeActAsPlan({
        actions: ['create'],
        before: null,
        after: validActAsAfter,
      }),
      newImage,
    ),
  );
  assert.doesNotThrow(() =>
    validateTerraformPlan(
      makeActAsPlan({
        actions: ['no-op'],
        before: validActAsAfter,
        after: validActAsAfter,
      }),
      newImage,
    ),
  );

  // Rejects any role other than roles/iam.serviceAccountUser
  for (const badRole of [
    'roles/iam.serviceAccountTokenCreator',
    'roles/iam.serviceAccountAdmin',
    'roles/owner',
  ]) {
    assert.throws(
      () =>
        validateTerraformPlan(
          makeActAsPlan({
            actions: ['create'],
            before: null,
            after: { ...validActAsAfter, role: badRole },
          }),
          newImage,
        ),
      /roles\/iam\.serviceAccountUser/,
    );
  }

  // Rejects broad principals or mismatched service accounts
  for (const badMember of [
    'allUsers',
    'allAuthenticatedUsers',
    'user:admin@example.com',
    'serviceAccount:*',
    'serviceAccount:other-sa@nido-api.iam.gserviceaccount.com',
  ]) {
    assert.throws(() =>
      validateTerraformPlan(
        makeActAsPlan({
          actions: ['create'],
          before: null,
          after: { ...validActAsAfter, member: badMember },
        }),
        newImage,
      ),
    );
  }

  // Rejects wrong target service_account_id (wrong SA, wrong project, or malformed path)
  for (const badTarget of [
    'projects/nido-api/serviceAccounts/other-sa@nido-api.iam.gserviceaccount.com',
    `projects/other-project/serviceAccounts/${prodInvokerSa}`,
    prodInvokerSa,
  ]) {
    assert.throws(() =>
      validateTerraformPlan(
        makeActAsPlan({
          actions: ['create'],
          before: null,
          after: { ...validActAsAfter, service_account_id: badTarget },
        }),
        newImage,
      ),
    );
  }

  // Rejects deletion or destructive replacement
  for (const destructiveActions of [['delete'], ['delete', 'create']]) {
    assert.throws(
      () =>
        validateTerraformPlan(
          makeActAsPlan({
            actions: destructiveActions,
            before: validActAsAfter,
            after: destructiveActions.includes('create')
              ? validActAsAfter
              : null,
          }),
          newImage,
        ),
      /Plan must not delete resources/,
    );
  }
});
