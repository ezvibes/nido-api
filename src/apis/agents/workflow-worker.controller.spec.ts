import {
  BadRequestException,
  InternalServerErrorException,
  ServiceUnavailableException,
} from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import { GoogleOidcGuard } from '../../auth/guards/google-oidc.guard';
import { WorkflowStepExecutionError } from '../../contracts';
import { WorkflowRunnerService } from './workflow-runner.service';
import { WorkflowWorkerController } from './workflow-worker.controller';

describe('WorkflowWorkerController', () => {
  let controller: WorkflowWorkerController;
  let workflowRunnerService: { claimAndExecuteRun: jest.Mock };

  beforeEach(async () => {
    workflowRunnerService = {
      claimAndExecuteRun: jest.fn(),
    };

    const module: TestingModule = await Test.createTestingModule({
      controllers: [WorkflowWorkerController],
      providers: [
        {
          provide: WorkflowRunnerService,
          useValue: workflowRunnerService,
        },
      ],
    })
      .overrideGuard(GoogleOidcGuard)
      .useValue({ canActivate: jest.fn(() => true) })
      .compile();

    controller = module.get<WorkflowWorkerController>(WorkflowWorkerController);
  });

  it('rejects invalid payloads with BadRequestException', async () => {
    await expect(
      controller.executeStep({ runId: 'not-a-uuid' }),
    ).rejects.toThrow(BadRequestException);

    await expect(
      controller.executeStep({
        runId: '8f96ce70-4e5a-4b95-a2f0-5197825d1e2e',
        unexpectedField: true,
      }),
    ).rejects.toThrow(BadRequestException);
  });

  it('delegates valid payload to WorkflowRunnerService and returns 200 summary', async () => {
    const runId = '8f96ce70-4e5a-4b95-a2f0-5197825d1e2e';
    workflowRunnerService.claimAndExecuteRun.mockResolvedValue({
      run: { id: runId, status: 'succeeded' },
      stepsExecuted: ['step_a'],
      stepsSkipped: [],
    });

    const result = await controller.executeStep({
      runId,
      fromStepKey: 'step_a',
      dryRun: true,
    });

    expect(workflowRunnerService.claimAndExecuteRun).toHaveBeenCalledWith(
      runId,
      {
        fromStepKey: 'step_a',
        dryRun: true,
      },
    );
    expect(result).toEqual({
      success: true,
      runId,
      status: 'succeeded',
      skipped: false,
      terminalFailure: false,
      stepsExecuted: ['step_a'],
      stepsSkipped: [],
    });
  });

  it('returns 200 payload on terminalFailure so Cloud Tasks halts retries', async () => {
    const runId = '8f96ce70-4e5a-4b95-a2f0-5197825d1e2e';
    workflowRunnerService.claimAndExecuteRun.mockResolvedValue({
      run: { id: runId, status: 'failed' },
      terminalFailure: true,
      stepsExecuted: [],
      stepsSkipped: [],
    });

    const result = await controller.executeStep({ runId });

    expect(result.success).toBe(false);
    expect(result.terminalFailure).toBe(true);
    expect(result.status).toBe('failed');
  });

  it('propagates 503 ServiceUnavailableException on active lease contention', async () => {
    const runId = '8f96ce70-4e5a-4b95-a2f0-5197825d1e2e';
    workflowRunnerService.claimAndExecuteRun.mockRejectedValue(
      new ServiceUnavailableException('actively leased'),
    );

    await expect(controller.executeStep({ runId })).rejects.toThrow(
      ServiceUnavailableException,
    );
  });

  it('wraps retryable non-HTTP errors in 500 InternalServerErrorException', async () => {
    const runId = '8f96ce70-4e5a-4b95-a2f0-5197825d1e2e';
    workflowRunnerService.claimAndExecuteRun.mockRejectedValue(
      new WorkflowStepExecutionError('transient_network', 'upstream reset'),
    );

    await expect(controller.executeStep({ runId })).rejects.toThrow(
      InternalServerErrorException,
    );
  });
});
