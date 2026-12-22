import { randomUUID } from 'node:crypto';
import {
  BadRequestException,
  Injectable,
  Logger,
  NotFoundException,
  Optional,
  ServiceUnavailableException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import {
  type AgentUsageTotals,
  isRetryableErrorCategory,
  isTerminalAgentRunStatus,
  type StepCheckpoint,
  type WorkflowDefinition,
  type WorkflowErrorCategory,
  type WorkflowStepContract,
  WorkflowStepExecutionError,
  type WorkflowTriggerType,
} from '../../contracts';
import {
  createZeroAgentUsageTotals,
  mergeAgentUsageTotals,
} from '../../common/ai/gemini-usage.util';
import {
  AgentOpsPersistenceService,
  WorkflowLeaseLostError,
} from './agent-ops-persistence.service';
import { AgentRun } from './entities/agent-run.entity';

const DEFAULT_LEASE_DURATION_MS = 10 * 60 * 1000; // 10 minutes
const DEFAULT_MAX_ATTEMPTS = 3;

export interface StartWorkflowRunParams {
  workflowId: string;
  windowKey?: string | null;
  env?: string;
  triggerType?: WorkflowTriggerType;
  missionKey?: string | null;
  externalEvidenceRef?: string | null;
  initiatedByUserId?: number | null;
  initiatedByPrincipal?: string | null;
  inputSummary?: Record<string, unknown>;
  maxAttempts?: number;
  deadlineAt?: Date | null;
}

export interface StartWorkflowRunResult {
  deduplicated: boolean;
  run: AgentRun;
}

export interface ClaimAndExecuteOptions {
  fromStepKey?: string;
  dryRun?: boolean;
  workerId?: string;
}

export interface WorkflowExecutionResult {
  run: AgentRun;
  skipped?: boolean;
  terminalFailure?: boolean;
  stepsExecuted: string[];
  stepsSkipped: string[];
}

export interface ReplayWorkflowRunOptions {
  fromStepKey?: string;
  dryRun?: boolean;
  initiatedByUserId?: number | null;
  initiatedByPrincipal?: string | null;
}

function isUniqueIdempotencyViolation(error: unknown): boolean {
  if (!error || typeof error !== 'object') {
    return false;
  }
  const err = error as {
    code?: string;
    constraint?: string;
    driverError?: { code?: string; constraint?: string };
  };
  const code = err.code ?? err.driverError?.code;
  const constraint = err.constraint ?? err.driverError?.constraint;
  if (code !== '23505') {
    return false;
  }
  return !constraint || constraint === 'UQ_agent_runs_idempotency_key';
}

function inferItemCount(value: unknown): number {
  if (value === null || value === undefined) {
    return 0;
  }
  if (Array.isArray(value)) {
    return value.length;
  }
  if (typeof value === 'object') {
    const record = value as Record<string, unknown>;
    if (Array.isArray(record.items)) {
      return record.items.length;
    }
    return 1;
  }
  return 1;
}

function classifyStepError(error: unknown): WorkflowErrorCategory {
  if (error instanceof WorkflowStepExecutionError) {
    return error.category;
  }
  if (
    error instanceof Error &&
    (error.name === 'AbortError' || error.name === 'TimeoutError')
  ) {
    return 'timeout';
  }
  return 'invariant_violation';
}

function normalizeOutputSummary(output: unknown): Record<string, unknown> {
  if (output && typeof output === 'object' && !Array.isArray(output)) {
    return output as Record<string, unknown>;
  }
  return { result: output ?? null };
}

@Injectable()
export class WorkflowRunnerService {
  private readonly logger = new Logger(WorkflowRunnerService.name);
  private readonly workflows = new Map<string, WorkflowDefinition>();

  constructor(
    @InjectRepository(AgentRun)
    private readonly runRepo: Repository<AgentRun>,
    private readonly agentOpsPersistence: AgentOpsPersistenceService,
    @Optional()
    private readonly configService?: ConfigService,
  ) {}

  registerWorkflow(def: WorkflowDefinition): void {
    const workflowId = def.workflowId?.trim();
    if (!workflowId) {
      throw new BadRequestException('workflowId is required');
    }
    if (!def.steps || def.steps.length === 0) {
      throw new BadRequestException(
        `Workflow "${workflowId}" must declare at least one step`,
      );
    }

    const seenKeys = new Set<string>();
    for (const step of def.steps) {
      const key = step.stepKey?.trim();
      if (!key) {
        throw new BadRequestException(
          `Workflow "${workflowId}" contains a step without a stepKey`,
        );
      }
      if (seenKeys.has(key)) {
        throw new BadRequestException(
          `Workflow "${workflowId}" has duplicate stepKey "${key}"`,
        );
      }
      if (!Number.isFinite(step.timeoutMs) || step.timeoutMs <= 0) {
        throw new BadRequestException(
          `Workflow "${workflowId}" step "${key}" must have timeoutMs > 0`,
        );
      }
      seenKeys.add(key);
    }

    this.workflows.set(workflowId, def);
  }

  getWorkflow(workflowId: string): WorkflowDefinition | undefined {
    return this.workflows.get(workflowId);
  }

  listWorkflows(): WorkflowDefinition[] {
    return Array.from(this.workflows.values());
  }

  async startOrDeduplicateRun(
    params: StartWorkflowRunParams,
  ): Promise<StartWorkflowRunResult> {
    const workflow = this.getWorkflow(params.workflowId);
    if (!workflow) {
      throw new NotFoundException(
        `Workflow "${params.workflowId}" is not registered`,
      );
    }

    const windowKey = params.windowKey?.trim() || null;
    const env =
      params.env?.trim() ||
      this.configService?.get<string>('NODE_ENV')?.trim() ||
      process.env.NODE_ENV ||
      'development';

    const idempotencyKey = windowKey
      ? `${workflow.workflowId}:${windowKey}:${env}`
      : null;

    if (idempotencyKey) {
      const existing = await this.runRepo.findOne({
        where: { idempotencyKey },
      });
      if (existing) {
        return { deduplicated: true, run: existing };
      }
    }

    try {
      const run = await this.agentOpsPersistence.createRun({
        agentKey: workflow.agentKey,
        workflowId: workflow.workflowId,
        workflowVersion: workflow.workflowVersion,
        missionKey: params.missionKey ?? null,
        externalEvidenceRef: params.externalEvidenceRef ?? null,
        initiatedByUserId: params.initiatedByUserId ?? null,
        initiatedByPrincipal: params.initiatedByPrincipal ?? null,
        idempotencyKey,
        triggerType: params.triggerType ?? 'manual',
        windowKey,
        executorType: workflow.defaultExecutorType ?? 'deterministic',
        aiInvoked: false,
        currentStepKey: null,
        stepCheckpoints: {},
        attemptCount: 0,
        maxAttempts:
          params.maxAttempts ??
          workflow.defaultMaxAttempts ??
          DEFAULT_MAX_ATTEMPTS,
        deadlineAt: params.deadlineAt ?? null,
        inputSummary: params.inputSummary ?? {},
      });

      await this.agentOpsPersistence.appendEvent({
        runId: run.id,
        eventType: 'run_queued',
        message: `Workflow "${workflow.workflowId}" (${workflow.workflowVersion}) queued.`,
        payload: {
          workflowId: workflow.workflowId,
          workflowVersion: workflow.workflowVersion,
          triggerType: run.triggerType,
          windowKey,
          idempotencyKey,
        },
      });

      return { deduplicated: false, run };
    } catch (error) {
      if (idempotencyKey && isUniqueIdempotencyViolation(error)) {
        const existing = await this.runRepo.findOne({
          where: { idempotencyKey },
        });
        if (existing) {
          return { deduplicated: true, run: existing };
        }
      }
      throw error;
    }
  }

  async claimAndExecuteRun(
    runId: string,
    options: ClaimAndExecuteOptions = {},
  ): Promise<WorkflowExecutionResult> {
    const workerLabel =
      options.workerId?.trim() || `workflow-worker-${process.pid}`;
    const leaseOwner = `${workerLabel.slice(0, 90)}:${randomUUID()}`;
    const now = new Date();
    const leaseExpiresAt = new Date(now.getTime() + DEFAULT_LEASE_DURATION_MS);

    const claimResult = await this.runRepo
      .createQueryBuilder()
      .update(AgentRun)
      .set({
        status: 'running',
        leaseOwner,
        leaseExpiresAt,
        attemptCount: () => '"attempt_count" + 1',
        startedAt: () => 'COALESCE("started_at", NOW())',
      })
      .where('id = :id', { id: runId })
      .andWhere(`status IN ('queued', 'running')`)
      .andWhere('(lease_expires_at IS NULL OR lease_expires_at <= NOW())')
      .execute();

    if ((claimResult.affected ?? 0) === 0) {
      const existing = await this.runRepo.findOne({ where: { id: runId } });
      if (!existing) {
        throw new NotFoundException(`AgentRun ${runId} not found`);
      }

      if (
        isTerminalAgentRunStatus(existing.status) ||
        existing.status === 'waiting_for_approval'
      ) {
        this.logger.log(
          `Workflow run ${runId} is already in status "${existing.status}". Skipping duplicate delivery.`,
        );
        return {
          run: existing,
          skipped: true,
          stepsExecuted: [],
          stepsSkipped: [],
        };
      }

      this.logger.warn(
        `Workflow run ${runId} lease currently held by ${existing.leaseOwner ?? 'unknown'} until ${existing.leaseExpiresAt?.toISOString() ?? 'unknown'}. Returning 503 for backoff.`,
      );
      throw new ServiceUnavailableException(
        `Workflow run ${runId} is actively leased by another worker.`,
      );
    }

    const run = await this.runRepo.findOne({ where: { id: runId } });
    if (!run) {
      throw new NotFoundException(`AgentRun ${runId} not found after claim`);
    }
    if (run.leaseOwner !== leaseOwner) {
      throw new WorkflowLeaseLostError(runId);
    }

    const workflow = run.workflowId
      ? this.getWorkflow(run.workflowId)
      : undefined;
    if (!workflow) {
      return this.finalizeTerminalFailure(
        run,
        leaseOwner,
        run.workflowId ?? 'unknown',
        null,
        'invariant_violation',
        `Workflow "${run.workflowId ?? 'null'}" is not registered`,
        run.stepCheckpoints ?? {},
        run.aiInvoked ?? false,
        run.usageTotals ?? null,
        [],
        [],
      );
    }

    // Extend lease if workflow defines a custom leaseDurationMs
    if (
      workflow.leaseDurationMs &&
      workflow.leaseDurationMs !== DEFAULT_LEASE_DURATION_MS
    ) {
      const customLeaseExpiresAt = new Date(
        Date.now() + workflow.leaseDurationMs,
      );
      await this.agentOpsPersistence.updateLeasedWorkflowRun(
        run.id,
        leaseOwner,
        {
          leaseExpiresAt: customLeaseExpiresAt,
        },
      );
      run.leaseExpiresAt = customLeaseExpiresAt;
    }

    const dryRun = Boolean(
      options.dryRun ?? (run.inputSummary as { dryRun?: unknown })?.dryRun,
    );

    await this.agentOpsPersistence.appendEvent({
      runId: run.id,
      eventType: 'run_started',
      message: `Claimed workflow "${workflow.workflowId}" (attempt ${run.attemptCount}/${run.maxAttempts}).`,
      payload: {
        workflowId: workflow.workflowId,
        workflowVersion: workflow.workflowVersion,
        attemptCount: run.attemptCount,
        maxAttempts: run.maxAttempts,
        leaseOwner,
        dryRun,
      },
    });

    const checkpoints: Record<string, StepCheckpoint> = {
      ...(run.stepCheckpoints ?? {}),
    };
    let aiInvoked = Boolean(run.aiInvoked);
    let usageTotals: AgentUsageTotals | null = run.usageTotals ?? null;
    const priorOutputs: Record<string, unknown> = {};
    let currentInput: unknown = run.inputSummary ?? {};
    const stepsExecuted: string[] = [];
    const stepsSkipped: string[] = [];

    let forceRunFromIndex = -1;
    if (options.fromStepKey) {
      forceRunFromIndex = workflow.steps.findIndex(
        (s) => s.stepKey === options.fromStepKey,
      );
      if (forceRunFromIndex === -1) {
        return this.finalizeTerminalFailure(
          run,
          leaseOwner,
          workflow.workflowId,
          options.fromStepKey,
          'invariant_violation',
          `Requested fromStepKey "${options.fromStepKey}" not found in workflow "${workflow.workflowId}"`,
          checkpoints,
          aiInvoked,
          usageTotals,
          stepsExecuted,
          stepsSkipped,
        );
      }
    }

    let activeStepKey: string | null = null;
    let activeStepStartedAt = Date.now();
    let activeStepAiInvoked = false;
    let activeStepFallbackUsed = false;

    try {
      for (let i = 0; i < workflow.steps.length; i += 1) {
        const step = workflow.steps[i];
        const existingCheckpoint = checkpoints[step.stepKey];
        const shouldSkipCheckpoint =
          existingCheckpoint?.status === 'succeeded' &&
          (forceRunFromIndex === -1 || i < forceRunFromIndex);

        if (shouldSkipCheckpoint) {
          priorOutputs[step.stepKey] = existingCheckpoint.output;
          currentInput = existingCheckpoint.output;
          stepsSkipped.push(step.stepKey);
          continue;
        }

        activeStepKey = step.stepKey;
        activeStepStartedAt = Date.now();
        activeStepAiInvoked = step.executorType === 'agent';
        activeStepFallbackUsed = false;

        await this.agentOpsPersistence.updateLeasedWorkflowRun(
          run.id,
          leaseOwner,
          {
            currentStepKey: step.stepKey,
          },
        );

        const parsedInput = step.inputSchema.safeParse(currentInput);
        if (!parsedInput.success) {
          throw new WorkflowStepExecutionError(
            'schema_validation',
            `Step "${step.stepKey}" input validation failed: ${parsedInput.error.issues.map((issue) => issue.message).join('; ')}`,
            { stepKey: step.stepKey },
          );
        }

        let itemsIn = inferItemCount(parsedInput.data);
        let itemsOut: number | undefined;
        let stepUsage: AgentUsageTotals | null = null;

        const rawOutput: unknown = await this.executeStepWithTimeout(
          step,
          parsedInput.data,
          {
            runId: run.id,
            workflowId: workflow.workflowId,
            workflowVersion: workflow.workflowVersion,
            windowKey: run.windowKey ?? null,
            triggerType: run.triggerType,
            dryRun,
            attemptCount: run.attemptCount,
            priorOutputs: Object.freeze({ ...priorOutputs }),
            recordUsage: (usage) => {
              stepUsage = stepUsage
                ? mergeAgentUsageTotals(stepUsage, usage)
                : usage;
            },
            markAiInvoked: () => {
              activeStepAiInvoked = true;
            },
            markFallbackUsed: () => {
              activeStepFallbackUsed = true;
            },
            reportItemCounts: (counts) => {
              if (counts.itemsIn !== undefined) {
                itemsIn = counts.itemsIn;
              }
              if (counts.itemsOut !== undefined) {
                itemsOut = counts.itemsOut;
              }
            },
          },
        );

        const parsedOutput = step.outputSchema.safeParse(rawOutput);
        if (!parsedOutput.success) {
          throw new WorkflowStepExecutionError(
            'schema_validation',
            `Step "${step.stepKey}" output validation failed: ${parsedOutput.error.issues.map((issue) => issue.message).join('; ')}`,
            { stepKey: step.stepKey },
          );
        }

        const validatedOutput: unknown = parsedOutput.data;
        const durationMs = Math.max(0, Date.now() - activeStepStartedAt);
        const resolvedItemsOut =
          itemsOut !== undefined ? itemsOut : inferItemCount(validatedOutput);

        if (activeStepAiInvoked) {
          aiInvoked = true;
        }
        if (stepUsage) {
          usageTotals = usageTotals
            ? mergeAgentUsageTotals(usageTotals, stepUsage)
            : stepUsage;
        }

        checkpoints[step.stepKey] = {
          status: 'succeeded',
          completedAt: new Date().toISOString(),
          durationMs,
          aiInvoked: activeStepAiInvoked,
          fallbackUsed: activeStepFallbackUsed,
          output: validatedOutput,
        };

        priorOutputs[step.stepKey] = validatedOutput;
        currentInput = validatedOutput;
        stepsExecuted.push(step.stepKey);

        const persistedUsageTotals =
          usageTotals ?? (!aiInvoked ? createZeroAgentUsageTotals() : null);

        await this.agentOpsPersistence.updateLeasedWorkflowRun(
          run.id,
          leaseOwner,
          {
            currentStepKey: step.stepKey,
            stepCheckpoints: checkpoints,
            aiInvoked,
            usageTotals: persistedUsageTotals,
          },
        );

        await this.agentOpsPersistence.appendEvent({
          runId: run.id,
          eventType: 'step_progress',
          message: `Step "${step.stepKey}" succeeded in ${durationMs}ms.`,
          payload: {
            stepKey: step.stepKey,
            executorType: step.executorType,
            durationMs,
            itemsIn,
            itemsOut: resolvedItemsOut,
            aiInvoked: activeStepAiInvoked,
            fallbackUsed: activeStepFallbackUsed,
          },
        });
      }

      const finalUsageTotals =
        usageTotals ?? (!aiInvoked ? createZeroAgentUsageTotals() : null);
      const outputSummary = normalizeOutputSummary(currentInput);
      const finalStatus =
        workflow.approvalGatePolicy !== 'none'
          ? 'waiting_for_approval'
          : 'succeeded';

      await this.agentOpsPersistence.updateLeasedWorkflowRun(
        run.id,
        leaseOwner,
        {
          status: finalStatus,
          completedAt: finalStatus === 'succeeded' ? new Date() : null,
          outputSummary,
          currentStepKey: null,
          stepCheckpoints: checkpoints,
          aiInvoked,
          usageTotals: finalUsageTotals,
          leaseOwner: null,
          leaseExpiresAt: null,
        },
      );

      const finalRun = await this.runRepo.findOneByOrFail({ id: run.id });

      await this.agentOpsPersistence.appendEvent({
        runId: run.id,
        eventType:
          finalStatus === 'waiting_for_approval'
            ? 'approval_requested'
            : 'run_succeeded',
        message:
          finalStatus === 'waiting_for_approval'
            ? `Workflow "${workflow.workflowId}" staged for human approval (${stepsExecuted.length} executed, ${stepsSkipped.length} skipped).`
            : `Workflow "${workflow.workflowId}" completed (${stepsExecuted.length} executed, ${stepsSkipped.length} skipped).`,
        payload: {
          workflowId: workflow.workflowId,
          stepsExecuted,
          stepsSkipped,
          aiInvoked,
          finalStatus,
        },
      });

      return {
        run: finalRun,
        stepsExecuted,
        stepsSkipped,
      };
    } catch (error) {
      if (error instanceof WorkflowLeaseLostError) throw error;
      const category = classifyStepError(error);
      const errorMessage =
        error instanceof Error ? error.message : String(error);

      if (activeStepKey) {
        checkpoints[activeStepKey] = {
          status: 'failed',
          completedAt: new Date().toISOString(),
          durationMs: Math.max(0, Date.now() - activeStepStartedAt),
          aiInvoked: activeStepAiInvoked,
          fallbackUsed: activeStepFallbackUsed,
          errorCategory: category,
        };
      }

      const retryable = isRetryableErrorCategory(category);
      if (retryable && run.attemptCount < run.maxAttempts) {
        await this.agentOpsPersistence.updateLeasedWorkflowRun(
          run.id,
          leaseOwner,
          {
            stepCheckpoints: checkpoints,
            aiInvoked,
            usageTotals,
            leaseOwner: null,
            leaseExpiresAt: null,
          },
        );

        this.logger.warn(
          `Retryable workflow failure in "${workflow.workflowId}" (run=${run.id}, step=${activeStepKey ?? 'unknown'}, category=${category}, attempt=${run.attemptCount}/${run.maxAttempts}): ${errorMessage}`,
        );

        throw error;
      }

      return this.finalizeTerminalFailure(
        run,
        leaseOwner,
        workflow.workflowId,
        activeStepKey,
        category,
        errorMessage,
        checkpoints,
        aiInvoked,
        usageTotals,
        stepsExecuted,
        stepsSkipped,
      );
    }
  }

  async replayRun(
    parentRunId: string,
    options: ReplayWorkflowRunOptions = {},
  ): Promise<AgentRun> {
    const parentRun = await this.runRepo.findOne({
      where: { id: parentRunId },
    });
    if (!parentRun) {
      throw new NotFoundException(`Parent AgentRun ${parentRunId} not found`);
    }

    const workflow = parentRun.workflowId
      ? this.getWorkflow(parentRun.workflowId)
      : undefined;
    if (!workflow) {
      throw new BadRequestException(
        `Cannot replay run ${parentRunId}: workflow "${parentRun.workflowId ?? 'null'}" is not registered`,
      );
    }

    const copiedCheckpoints: Record<string, StepCheckpoint> = {};
    if (options.fromStepKey) {
      const targetIndex = workflow.steps.findIndex(
        (step) => step.stepKey === options.fromStepKey,
      );
      if (targetIndex === -1) {
        throw new BadRequestException(
          `Unknown fromStepKey "${options.fromStepKey}" for workflow "${workflow.workflowId}"`,
        );
      }

      const parentCheckpoints = parentRun.stepCheckpoints ?? {};
      for (const step of workflow.steps.slice(0, targetIndex)) {
        const checkpoint = parentCheckpoints[step.stepKey];
        if (checkpoint?.status === 'succeeded') {
          copiedCheckpoints[step.stepKey] = checkpoint;
        }
      }
    }

    const childInputSummary: Record<string, unknown> = {
      ...(parentRun.inputSummary ?? {}),
      ...(options.dryRun !== undefined ? { dryRun: options.dryRun } : {}),
    };

    const childRun = await this.agentOpsPersistence.createRun({
      agentKey: parentRun.agentKey,
      workflowId: parentRun.workflowId,
      workflowVersion: workflow.workflowVersion,
      missionKey: parentRun.missionKey,
      parentRunId: parentRun.id,
      idempotencyKey: null,
      triggerType: 'manual',
      windowKey: parentRun.windowKey,
      executorType: parentRun.executorType,
      aiInvoked: false,
      initiatedByUserId:
        options.initiatedByUserId !== undefined
          ? options.initiatedByUserId
          : parentRun.initiatedByUserId,
      initiatedByPrincipal:
        options.initiatedByPrincipal !== undefined
          ? options.initiatedByPrincipal
          : parentRun.initiatedByPrincipal,
      stepCheckpoints: copiedCheckpoints,
      maxAttempts: parentRun.maxAttempts,
      inputSummary: childInputSummary,
    });

    await this.agentOpsPersistence.appendEvent({
      runId: childRun.id,
      eventType: 'run_queued',
      message: `Replayed workflow "${workflow.workflowId}" from parent run ${parentRun.id}.`,
      payload: {
        parentRunId: parentRun.id,
        fromStepKey: options.fromStepKey ?? null,
        dryRun: Boolean(options.dryRun),
        preservedSteps: Object.keys(copiedCheckpoints),
      },
    });

    return childRun;
  }

  private async executeStepWithTimeout<TIn, TOut>(
    step: WorkflowStepContract<TIn, TOut>,
    input: TIn,
    ctxWithoutSignal: Omit<
      Parameters<WorkflowStepContract<TIn, TOut>['execute']>[1],
      'signal'
    >,
  ): Promise<TOut> {
    const controller = new AbortController();
    let timer: NodeJS.Timeout | undefined;
    let timedOut = false;

    const stepPromise = Promise.resolve().then(() =>
      step.execute(input, { ...ctxWithoutSignal, signal: controller.signal }),
    );

    const timeoutPromise = new Promise<never>((_, reject) => {
      timer = setTimeout(() => {
        timedOut = true;
        controller.abort();
        // Prevent unhandled rejection if the aborted step rejects after Promise.race settles
        void stepPromise.catch(() => undefined);
        reject(
          new WorkflowStepExecutionError(
            'timeout',
            `Step "${step.stepKey}" timed out after ${step.timeoutMs}ms`,
            { stepKey: step.stepKey },
          ),
        );
      }, step.timeoutMs);
    });

    try {
      return await Promise.race([stepPromise, timeoutPromise]);
    } finally {
      if (timer) {
        clearTimeout(timer);
      }
      if (timedOut) {
        void stepPromise.catch(() => undefined);
      }
    }
  }

  private async finalizeTerminalFailure(
    run: AgentRun,
    leaseOwner: string,
    workflowId: string,
    failedStepKey: string | null,
    category: WorkflowErrorCategory,
    errorMessage: string,
    checkpoints: Record<string, StepCheckpoint>,
    aiInvoked: boolean,
    usageTotals: AgentUsageTotals | null,
    stepsExecuted: string[],
    stepsSkipped: string[],
  ): Promise<WorkflowExecutionResult> {
    const finalUsageTotals =
      usageTotals ?? (!aiInvoked ? createZeroAgentUsageTotals() : null);

    await this.agentOpsPersistence.updateLeasedWorkflowRun(run.id, leaseOwner, {
      status: 'failed',
      completedAt: new Date(),
      terminalErrorCategory: category,
      stepCheckpoints: checkpoints,
      aiInvoked,
      usageTotals: finalUsageTotals,
      leaseOwner: null,
      leaseExpiresAt: null,
    });

    const failedRun = await this.runRepo.findOneByOrFail({ id: run.id });

    await this.agentOpsPersistence.appendEvent({
      runId: run.id,
      eventType: 'run_failed',
      message: `Workflow "${workflowId}" failed terminally (${category}): ${errorMessage}`,
      payload: {
        workflowId,
        failedStepKey,
        errorCategory: category,
        attemptCount: run.attemptCount,
        maxAttempts: run.maxAttempts,
      },
    });

    this.logger.error({
      severity: 'ALERT',
      workflow_escalation: true,
      workflowId,
      runId: run.id,
      failedStepKey,
      errorCategory: category,
      attemptCount: run.attemptCount,
      maxAttempts: run.maxAttempts,
      message: errorMessage,
    });

    return {
      run: failedRun,
      terminalFailure: true,
      stepsExecuted,
      stepsSkipped,
    };
  }
}
