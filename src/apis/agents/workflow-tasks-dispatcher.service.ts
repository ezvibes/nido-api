import { CloudTasksClient } from '@google-cloud/tasks';
import {
  Injectable,
  Logger,
  ServiceUnavailableException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';

@Injectable()
export class WorkflowTasksDispatcherService {
  private readonly logger = new Logger(WorkflowTasksDispatcherService.name);
  private tasksClient?: CloudTasksClient;

  constructor(private readonly config: ConfigService) {}

  assertConfigured() {
    this.getDispatchConfig();
  }

  async dispatchRun(runId: string): Promise<void> {
    const { queuePath, serviceAccountEmail, audience, workerUrl } =
      this.getDispatchConfig();
    try {
      const client = (this.tasksClient ??= new CloudTasksClient());
      await client.createTask({
        parent: queuePath,
        task: {
          name: `${queuePath}/tasks/workflow-${runId}`,
          httpRequest: {
            httpMethod: 'POST',
            url: workerUrl,
            headers: { 'Content-Type': 'application/json' },
            oidcToken: { serviceAccountEmail, audience },
            // Replay already persisted its checkpoints and dry-run flag.
            body: Buffer.from(JSON.stringify({ runId })).toString('base64'),
          },
        },
      });
    } catch (error) {
      if ((error as { code?: unknown } | null)?.code === 6) {
        return; // ALREADY_EXISTS: a task for this exact run was accepted.
      }
      this.logger.error(
        `Could not dispatch workflow run ${runId}`,
        error instanceof Error ? error.stack : undefined,
      );
      throw new ServiceUnavailableException(
        `Workflow run ${runId} was saved, but task dispatch could not be confirmed.`,
      );
    }
  }

  private getDispatchConfig() {
    const queuePath = this.config.get<string>('CLOUD_TASKS_QUEUE_PATH')?.trim();
    const ingestionUrl = this.config
      .get<string>('INGESTION_WORKER_URL')
      ?.trim();
    const serviceAccountEmail = this.config
      .get<string>('CLOUD_TASKS_INVOKER_SA')
      ?.trim();
    const audience =
      this.config.get<string>('INGESTION_WORKER_AUDIENCE')?.trim() ||
      ingestionUrl?.replace(/\/internal\/.*$/, '');
    let workerUrl: string | undefined;
    try {
      if (ingestionUrl) {
        const base = new URL(ingestionUrl);
        if (base.protocol === 'https:') {
          workerUrl = new URL('/internal/workflows/execute-step', base).href;
        }
      }
    } catch {
      // Invalid configuration should not produce a successful replay response.
    }
    if (!queuePath || !serviceAccountEmail || !audience || !workerUrl) {
      throw new ServiceUnavailableException(
        'Workflow task dispatch unavailable.',
      );
    }
    return { queuePath, serviceAccountEmail, audience, workerUrl };
  }
}
