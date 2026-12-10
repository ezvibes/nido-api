import { CloudTasksClient } from '@google-cloud/tasks';
import { ServiceUnavailableException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { WorkflowTasksDispatcherService } from './workflow-tasks-dispatcher.service';

jest.mock('@google-cloud/tasks', () => ({
  CloudTasksClient: jest.fn(),
}));

describe('WorkflowTasksDispatcherService', () => {
  const queuePath = 'projects/p/locations/l/queues/q';
  const runId = '9f96ce70-4e5a-4b95-a2f0-5197825d1e2f';
  const createTask = jest.fn();
  let dispatcher: WorkflowTasksDispatcherService;

  beforeEach(() => {
    createTask.mockReset().mockResolvedValue([]);
    jest
      .mocked(CloudTasksClient)
      .mockReset()
      .mockImplementation(
        () =>
          ({
            createTask,
          }) as unknown as CloudTasksClient,
      );
    dispatcher = new WorkflowTasksDispatcherService(
      new ConfigService({
        CLOUD_TASKS_QUEUE_PATH: queuePath,
        INGESTION_WORKER_URL:
          'https://worker.example/internal/ingestion/process-job',
        INGESTION_WORKER_AUDIENCE: 'https://oidc-audience.example',
        CLOUD_TASKS_INVOKER_SA: 'tasks@example.com',
      }),
    );
  });

  it('enqueues an OIDC-authenticated workflow task with a stable task name', async () => {
    await dispatcher.dispatchRun(runId);
    expect(createTask).toHaveBeenCalledWith({
      parent: queuePath,
      task: {
        name: `${queuePath}/tasks/workflow-${runId}`,
        httpRequest: {
          httpMethod: 'POST',
          url: 'https://worker.example/internal/workflows/execute-step',
          headers: { 'Content-Type': 'application/json' },
          oidcToken: {
            serviceAccountEmail: 'tasks@example.com',
            audience: 'https://oidc-audience.example',
          },
          body: Buffer.from(JSON.stringify({ runId })).toString('base64'),
        },
      },
    });
  });

  it('accepts Cloud Tasks deduplication for the same run', async () => {
    createTask.mockRejectedValue({ code: 6 });
    await expect(dispatcher.dispatchRun(runId)).resolves.toBeUndefined();
  });

  it('reports unconfirmed dispatch without falsely acknowledging the replay', async () => {
    createTask.mockRejectedValue({ code: 14 });
    await expect(dispatcher.dispatchRun(runId)).rejects.toThrow(
      ServiceUnavailableException,
    );
  });

  it('rejects missing queue or worker configuration before enqueue', () => {
    const config = new ConfigService();
    // Deploy CI exports the worker settings; this test needs an empty config.
    jest.spyOn(config, 'get').mockReturnValue(undefined);
    const unconfigured = new WorkflowTasksDispatcherService(config);
    expect(() => unconfigured.assertConfigured()).toThrow(
      ServiceUnavailableException,
    );
    expect(CloudTasksClient).not.toHaveBeenCalled();
  });
});
