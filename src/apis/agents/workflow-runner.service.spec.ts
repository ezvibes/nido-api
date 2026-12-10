import {
  BadRequestException,
  Logger,
  NotFoundException,
  ServiceUnavailableException,
} from '@nestjs/common';
import { Repository } from 'typeorm';
import { z } from 'zod';
import {
  type WorkflowDefinition,
  WorkflowStepExecutionError,
} from '../../contracts';
import { extractGeminiUsageTotals } from '../../common/ai/gemini-usage.util';
import { GcpStructuredLogger } from '../../common/logging/gcp-structured-logger.service';
import { AgentOpsPersistenceService } from './agent-ops-persistence.service';
import { AgentApprovalRequest } from './entities/agent-approval-request.entity';
import { AgentRunEvent } from './entities/agent-run-event.entity';
import { AgentRun } from './entities/agent-run.entity';
import { WorkflowRunnerService } from './workflow-runner.service';

describe('WorkflowRunnerService', () => {
  let service: WorkflowRunnerService;
  let persistence: AgentOpsPersistenceService;
  let runsStore: Map<string, AgentRun>;
  let eventsStore: AgentRunEvent[];
  let idCounter: number;

  const nextUuid = () => {
    idCounter += 1;
    return `11111111-1111-4111-8111-${String(idCounter).padStart(12, '0')}`;
  };

  let mockRunRepo: {
    create: jest.Mock;
    save: jest.Mock;
    findOne: jest.Mock;
    findOneByOrFail: jest.Mock;
    find: jest.Mock;
    createQueryBuilder: jest.Mock;
  };

  beforeEach(() => {
    runsStore = new Map<string, AgentRun>();
    eventsStore = [];
    idCounter = 0;

    mockRunRepo = {
      create: jest.fn((data: Partial<AgentRun>) => ({ ...data })),
      save: jest.fn((run: AgentRun) => {
        // Enforce partial unique constraint on idempotencyKey like Postgres
        if (run.idempotencyKey) {
          for (const existing of runsStore.values()) {
            if (
              existing.id !== run.id &&
              existing.idempotencyKey === run.idempotencyKey
            ) {
              const pgErr = Object.assign(new Error('duplicate key value'), {
                code: '23505',
                constraint: 'UQ_agent_runs_idempotency_key',
              });
              return Promise.reject(pgErr);
            }
          }
        }
        const now = new Date();
        const persisted: AgentRun = {
          ...run,
          id: run.id ?? nextUuid(),
          createdAt: run.createdAt ?? now,
          updatedAt: now,
        };
        runsStore.set(persisted.id, persisted);
        return Promise.resolve({ ...persisted });
      }),
      findOne: jest.fn((options: { where?: Partial<AgentRun> }) => {
        const where = options?.where ?? {};
        for (const run of runsStore.values()) {
          if (where.id && run.id !== where.id) continue;
          if (
            where.idempotencyKey &&
            run.idempotencyKey !== where.idempotencyKey
          ) {
            continue;
          }
          return Promise.resolve({ ...run });
        }
        return Promise.resolve(null);
      }),
      findOneByOrFail: jest.fn(async ({ id }: { id: string }) => {
        const run = runsStore.get(id);
        if (!run) throw new Error('Missing run');
        return { ...run };
      }),
      find: jest.fn(() => Promise.resolve(Array.from(runsStore.values()))),
      createQueryBuilder: jest.fn(() => {
        let targetId: string | undefined;
        let expectedLeaseOwner: string | undefined;
        let setValues: Record<string, unknown> = {};
        const qb: {
          update: jest.Mock;
          set: jest.Mock;
          where: jest.Mock;
          andWhere: jest.Mock;
          execute: jest.Mock;
        } = {
          update: jest.fn(),
          set: jest.fn(),
          where: jest.fn(),
          andWhere: jest.fn(),
          execute: jest.fn(() => {
            if (!targetId) return Promise.resolve({ affected: 0 });
            const existing = runsStore.get(targetId);
            if (!existing) return Promise.resolve({ affected: 0 });
            const now = new Date();
            if (expectedLeaseOwner !== undefined) {
              if (
                existing.status !== 'running' ||
                existing.leaseOwner !== expectedLeaseOwner ||
                !existing.leaseExpiresAt ||
                existing.leaseExpiresAt <= now
              ) {
                return Promise.resolve({ affected: 0 });
              }
              runsStore.set(targetId, {
                ...existing,
                ...setValues,
                updatedAt: now,
              });
              return Promise.resolve({ affected: 1 });
            }
            const statusEligible =
              existing.status === 'queued' || existing.status === 'running';
            const leaseEligible =
              !existing.leaseExpiresAt ||
              existing.leaseExpiresAt.getTime() <= now.getTime();
            if (!statusEligible || !leaseEligible) {
              return Promise.resolve({ affected: 0 });
            }
            const updated: AgentRun = {
              ...existing,
              status: 'running',
              leaseOwner: (setValues.leaseOwner as string) ?? null,
              leaseExpiresAt: (setValues.leaseExpiresAt as Date) ?? null,
              attemptCount: (existing.attemptCount ?? 0) + 1,
              startedAt: existing.startedAt ?? now,
              updatedAt: now,
            };
            runsStore.set(targetId, updated);
            return Promise.resolve({ affected: 1 });
          }),
        };
        qb.update.mockReturnValue(qb);
        qb.set.mockImplementation((values: Record<string, unknown>) => {
          setValues = values;
          return qb;
        });
        qb.where.mockImplementation(
          (_clause: string, params: { id?: string }) => {
            targetId = params?.id;
            return qb;
          },
        );
        qb.andWhere.mockImplementation(
          (clause: string, params?: { leaseOwner?: string }) => {
            if (clause === 'lease_owner = :leaseOwner') {
              expectedLeaseOwner = params?.leaseOwner;
            }
            return qb;
          },
        );
        return qb;
      }),
    };

    const mockEventRepo = {
      create: jest.fn((data: Partial<AgentRunEvent>) => ({ ...data })),
      save: jest.fn((event: AgentRunEvent) => {
        const persisted: AgentRunEvent = {
          ...event,
          id: event.id ?? nextUuid(),
          createdAt: event.createdAt ?? new Date(),
        };
        eventsStore.push(persisted);
        return Promise.resolve(persisted);
      }),
      findOne: jest.fn((options: { where?: { runId?: string } }) => {
        const matching = eventsStore
          .filter((e) => e.runId === options?.where?.runId)
          .sort((a, b) => b.sequence - a.sequence);
        return Promise.resolve(matching[0] ?? null);
      }),
    };

    const mockApprovalRepo = {};

    persistence = new AgentOpsPersistenceService(
      mockRunRepo as unknown as Repository<AgentRun>,
      mockEventRepo as unknown as Repository<AgentRunEvent>,
      mockApprovalRepo as unknown as Repository<AgentApprovalRequest>,
    );

    service = new WorkflowRunnerService(
      mockRunRepo as unknown as Repository<AgentRun>,
      persistence,
    );
  });

  const buildSampleWorkflow = (
    overrides?: Partial<WorkflowDefinition>,
  ): WorkflowDefinition => ({
    workflowId: 'munchen.venue-scout',
    workflowVersion: 'v1',
    agentKey: 'munchen',
    defaultExecutorType: 'deterministic',
    approvalGatePolicy: 'none',
    defaultMaxAttempts: 3,
    steps: [
      {
        stepKey: 'fetch_calendar',
        executorType: 'deterministic',
        timeoutMs: 5000,
        inputSchema: z.object({ venueSlug: z.string() }),
        outputSchema: z.object({ items: z.array(z.string()) }),
        execute: (input: { venueSlug: string }) =>
          Promise.resolve({ items: [`${input.venueSlug}-show-1`] }),
      },
      {
        stepKey: 'normalize_events',
        executorType: 'deterministic',
        timeoutMs: 5000,
        inputSchema: z.object({ items: z.array(z.string()) }),
        outputSchema: z.object({
          normalizedCount: z.number(),
          items: z.array(z.string()),
        }),
        execute: (input: { items: string[] }) =>
          Promise.resolve({
            normalizedCount: input.items.length,
            items: input.items.map((item) => item.toUpperCase()),
          }),
      },
    ],
    ...overrides,
  });

  describe('workflow registry', () => {
    it('registers, retrieves, and lists workflows', () => {
      const def = buildSampleWorkflow();
      service.registerWorkflow(def);

      expect(service.getWorkflow('munchen.venue-scout')).toBe(def);
      expect(service.listWorkflows()).toHaveLength(1);
    });

    it('rejects duplicate step keys', () => {
      const def = buildSampleWorkflow({
        steps: [
          {
            stepKey: 'dup',
            executorType: 'deterministic',
            timeoutMs: 1000,
            inputSchema: z.any(),
            outputSchema: z.any(),
            execute: () => Promise.resolve({}),
          },
          {
            stepKey: 'dup',
            executorType: 'deterministic',
            timeoutMs: 1000,
            inputSchema: z.any(),
            outputSchema: z.any(),
            execute: () => Promise.resolve({}),
          },
        ],
      });

      expect(() => service.registerWorkflow(def)).toThrow(BadRequestException);
    });
  });

  describe('startOrDeduplicateRun', () => {
    it('creates a run and deduplicates subsequent calls for the same windowKey & env', async () => {
      service.registerWorkflow(buildSampleWorkflow());

      const first = await service.startOrDeduplicateRun({
        workflowId: 'munchen.venue-scout',
        windowKey: '2026-W49',
        env: 'production',
        triggerType: 'cron',
        inputSummary: { venueSlug: 'cats-cradle' },
      });

      expect(first.deduplicated).toBe(false);
      expect(first.run.idempotencyKey).toBe(
        'munchen.venue-scout:2026-W49:production',
      );
      expect(first.run.triggerType).toBe('cron');

      const second = await service.startOrDeduplicateRun({
        workflowId: 'munchen.venue-scout',
        windowKey: '2026-W49',
        env: 'production',
        triggerType: 'cron',
        inputSummary: { venueSlug: 'cats-cradle' },
      });

      expect(second.deduplicated).toBe(true);
      expect(second.run.id).toBe(first.run.id);
    });

    it('handles concurrent 23505 unique constraint races cleanly without throwing', async () => {
      service.registerWorkflow(buildSampleWorkflow());
      const first = await service.startOrDeduplicateRun({
        workflowId: 'munchen.venue-scout',
        windowKey: '2026-W50',
        env: 'dev',
      });

      // Simulate race where initial findOne returns null before insert hits 23505
      mockRunRepo.findOne
        .mockResolvedValueOnce(null)
        .mockResolvedValueOnce(first.run);

      const raced = await service.startOrDeduplicateRun({
        workflowId: 'munchen.venue-scout',
        windowKey: '2026-W50',
        env: 'dev',
      });

      expect(raced.deduplicated).toBe(true);
      expect(raced.run.id).toBe(first.run.id);
    });
  });

  describe('claimAndExecuteRun', () => {
    it('rejects a stale checkpoint without overwriting the replacement lease or emitting failure', async () => {
      const workflow = buildSampleWorkflow();
      const step = workflow.steps[0];
      service.registerWorkflow(workflow);
      const { run } = await service.startOrDeduplicateRun({
        workflowId: workflow.workflowId,
        inputSummary: { venueSlug: 'pour-house' },
      });
      const replacement = 'replacement-worker';
      step.execute = async () => {
        const current = runsStore.get(run.id)!;
        runsStore.set(run.id, {
          ...current,
          leaseOwner: replacement,
          leaseExpiresAt: new Date(Date.now() + 60_000),
          attemptCount: current.attemptCount + 1,
        });
        return { items: ['stale-output'] };
      };

      await expect(service.claimAndExecuteRun(run.id)).rejects.toBeInstanceOf(
        ServiceUnavailableException,
      );
      expect(runsStore.get(run.id)).toMatchObject({
        status: 'running',
        leaseOwner: replacement,
        stepCheckpoints: {},
      });
      expect(eventsStore.map(({ eventType }) => eventType)).toEqual([
        'run_queued',
        'run_started',
      ]);
    });

    it('executes deterministic steps sequentially, records checkpoints, events, and zero usage totals', async () => {
      service.registerWorkflow(buildSampleWorkflow());
      const { run } = await service.startOrDeduplicateRun({
        workflowId: 'munchen.venue-scout',
        windowKey: '2026-W49',
        env: 'test',
        inputSummary: { venueSlug: 'pour-house' },
      });

      const result = await service.claimAndExecuteRun(run.id);

      expect(result.skipped).toBeUndefined();
      expect(result.terminalFailure).toBeUndefined();
      expect(result.stepsExecuted).toEqual([
        'fetch_calendar',
        'normalize_events',
      ]);
      expect(result.stepsSkipped).toEqual([]);
      expect(result.run.status).toBe('succeeded');
      expect(result.run.aiInvoked).toBe(false);
      expect(result.run.leaseOwner).toBeNull();
      expect(result.run.leaseExpiresAt).toBeNull();
      expect(result.run.usageTotals).toEqual({
        inputTokens: 0,
        outputTokens: 0,
        totalTokens: 0,
        estimatedCostUsd: 0,
      });
      expect(result.run.stepCheckpoints.fetch_calendar.status).toBe(
        'succeeded',
      );
      expect(result.run.stepCheckpoints.normalize_events.output).toEqual({
        normalizedCount: 1,
        items: ['POUR-HOUSE-SHOW-1'],
      });

      const progressEvents = eventsStore.filter(
        (e) => e.runId === run.id && e.eventType === 'step_progress',
      );
      expect(progressEvents).toHaveLength(2);
      expect(progressEvents[0].payload).toMatchObject({
        stepKey: 'fetch_calendar',
        executorType: 'deterministic',
        aiInvoked: false,
        fallbackUsed: false,
      });
    });

    it('skips already-succeeded checkpoints and forwards their output to subsequent steps', async () => {
      const step1Spy = jest.fn(() =>
        Promise.resolve({ items: ['should-not-run'] }),
      );
      const step2Spy = jest.fn((input: { items: string[] }) =>
        Promise.resolve({
          normalizedCount: input.items.length,
          items: input.items.map((x) => x.toUpperCase()),
        }),
      );

      service.registerWorkflow(
        buildSampleWorkflow({
          steps: [
            {
              stepKey: 'fetch_calendar',
              executorType: 'deterministic',
              timeoutMs: 5000,
              inputSchema: z.object({ venueSlug: z.string() }),
              outputSchema: z.object({ items: z.array(z.string()) }),
              execute: step1Spy,
            },
            {
              stepKey: 'normalize_events',
              executorType: 'deterministic',
              timeoutMs: 5000,
              inputSchema: z.object({ items: z.array(z.string()) }),
              outputSchema: z.object({
                normalizedCount: z.number(),
                items: z.array(z.string()),
              }),
              execute: step2Spy,
            },
          ],
        }),
      );

      const { run } = await service.startOrDeduplicateRun({
        workflowId: 'munchen.venue-scout',
        inputSummary: { venueSlug: 'lincoln' },
      });

      // Pre-populate checkpoint for step 1
      await persistence.updateRun(run.id, {
        stepCheckpoints: {
          fetch_calendar: {
            status: 'succeeded',
            completedAt: new Date().toISOString(),
            durationMs: 12,
            aiInvoked: false,
            fallbackUsed: false,
            output: { items: ['cached-show'] },
          },
        },
      });

      const result = await service.claimAndExecuteRun(run.id);

      expect(step1Spy).not.toHaveBeenCalled();
      expect(step2Spy).toHaveBeenCalledTimes(1);
      expect(result.stepsSkipped).toEqual(['fetch_calendar']);
      expect(result.stepsExecuted).toEqual(['normalize_events']);
      expect(result.run.outputSummary).toEqual({
        normalizedCount: 1,
        items: ['CACHED-SHOW'],
      });
    });

    it('returns skipped: true when run is already terminal', async () => {
      service.registerWorkflow(buildSampleWorkflow());
      const { run } = await service.startOrDeduplicateRun({
        workflowId: 'munchen.venue-scout',
        inputSummary: { venueSlug: 'motorco' },
      });

      await service.claimAndExecuteRun(run.id);
      const duplicate = await service.claimAndExecuteRun(run.id);

      expect(duplicate.skipped).toBe(true);
      expect(duplicate.run.status).toBe('succeeded');
    });

    it('throws ServiceUnavailableException (503) when lease is actively held', async () => {
      service.registerWorkflow(buildSampleWorkflow());
      const { run } = await service.startOrDeduplicateRun({
        workflowId: 'munchen.venue-scout',
        inputSummary: { venueSlug: 'haw-river' },
      });

      await persistence.updateRun(run.id, {
        leaseOwner: 'other-worker',
        leaseExpiresAt: new Date(Date.now() + 60_000),
      });

      await expect(service.claimAndExecuteRun(run.id)).rejects.toThrow(
        ServiceUnavailableException,
      );
    });

    it('clears lease and rethrows retryable error while attemptCount < maxAttempts', async () => {
      service.registerWorkflow(
        buildSampleWorkflow({
          defaultMaxAttempts: 3,
          steps: [
            {
              stepKey: 'flaky_fetch',
              executorType: 'deterministic',
              timeoutMs: 5000,
              inputSchema: z.any(),
              outputSchema: z.any(),
              execute: () =>
                Promise.reject(
                  new WorkflowStepExecutionError(
                    'transient_network',
                    'ECONNRESET',
                  ),
                ),
            },
          ],
        }),
      );

      const { run } = await service.startOrDeduplicateRun({
        workflowId: 'munchen.venue-scout',
      });

      await expect(service.claimAndExecuteRun(run.id)).rejects.toThrow(
        WorkflowStepExecutionError,
      );

      const persisted = runsStore.get(run.id)!;
      expect(persisted.status).toBe('running');
      expect(persisted.attemptCount).toBe(1);
      expect(persisted.leaseOwner).toBeNull();
      expect(persisted.leaseExpiresAt).toBeNull();
    });

    it('transitions to failed with ALERT log on terminal error or exhausted retries', async () => {
      const errorSpy = jest
        .spyOn(Logger.prototype, 'error')
        .mockImplementation(() => undefined);

      service.registerWorkflow(
        buildSampleWorkflow({
          defaultMaxAttempts: 3,
          steps: [
            {
              stepKey: 'validate_output',
              executorType: 'deterministic',
              timeoutMs: 5000,
              inputSchema: z.any(),
              outputSchema: z.object({ requiredField: z.string() }),
              // Returns invalid shape -> schema_validation terminal error
              execute: () =>
                Promise.resolve({ wrongField: 123 } as unknown as {
                  requiredField: string;
                }),
            },
          ],
        }),
      );

      const { run } = await service.startOrDeduplicateRun({
        workflowId: 'munchen.venue-scout',
      });

      const result = await service.claimAndExecuteRun(run.id);

      expect(result.terminalFailure).toBe(true);
      expect(result.run.status).toBe('failed');
      expect(result.run.terminalErrorCategory).toBe('schema_validation');
      expect(result.run.leaseOwner).toBeNull();
      expect(errorSpy).toHaveBeenCalledWith(
        expect.objectContaining({
          severity: 'ALERT',
          workflow_escalation: true,
          workflowId: 'munchen.venue-scout',
          runId: run.id,
          failedStepKey: 'validate_output',
          errorCategory: 'schema_validation',
        }),
      );

      // Verify end-to-end production JSON serialization via GcpStructuredLogger
      const prevLogFormat = process.env.LOG_FORMAT;
      process.env.LOG_FORMAT = 'json';
      const stderrSpy = jest
        .spyOn(process.stderr, 'write')
        .mockImplementation(() => true);
      try {
        const prodLogger = new GcpStructuredLogger('WorkflowRunnerService');
        const loggedPayload = errorSpy.mock.calls[0]?.[0] as Record<
          string,
          unknown
        >;
        prodLogger.error(loggedPayload);

        const rawLine = String(stderrSpy.mock.calls[0]?.[0] ?? '');
        const parsedLine = JSON.parse(rawLine) as Record<string, unknown>;
        expect(parsedLine.severity).toBe('ALERT');
        expect(parsedLine.workflow_escalation).toBe(true);
        expect(parsedLine.workflowId).toBe('munchen.venue-scout');
        expect(parsedLine.runId).toBe(run.id);
        expect(parsedLine.failedStepKey).toBe('validate_output');
        expect(parsedLine.errorCategory).toBe('schema_validation');
        expect(typeof parsedLine.message).toBe('string');
        expect(String(parsedLine.message)).not.toContain('"severity":"ALERT"');
      } finally {
        stderrSpy.mockRestore();
        if (prevLogFormat === undefined) {
          delete process.env.LOG_FORMAT;
        } else {
          process.env.LOG_FORMAT = prevLogFormat;
        }
      }

      errorSpy.mockRestore();
    });

    it('aggregates AI usage totals when a hybrid/agent step invokes Gemini', async () => {
      service.registerWorkflow(
        buildSampleWorkflow({
          defaultExecutorType: 'hybrid',
          steps: [
            {
              stepKey: 'extract_with_ai',
              executorType: 'hybrid',
              timeoutMs: 5000,
              inputSchema: z.any(),
              outputSchema: z.object({ ok: z.boolean() }),
              execute: (_input, ctx) => {
                ctx.markAiInvoked();
                ctx.recordUsage(
                  extractGeminiUsageTotals(
                    {
                      promptTokenCount: 1000,
                      candidatesTokenCount: 500,
                      totalTokenCount: 1500,
                    },
                    'gemini-3.6-flash',
                  ),
                );
                return Promise.resolve({ ok: true });
              },
            },
          ],
        }),
      );

      const { run } = await service.startOrDeduplicateRun({
        workflowId: 'munchen.venue-scout',
      });

      const result = await service.claimAndExecuteRun(run.id);

      expect(result.run.aiInvoked).toBe(true);
      expect(result.run.usageTotals).toEqual({
        inputTokens: 1000,
        outputTokens: 500,
        totalTokens: 1500,
        estimatedCostUsd: 0.00155,
        modelName: 'gemini-3.6-flash',
        provider: 'google-gemini',
      });
    });

    it('enforces step timeout and classifies it as timeout', async () => {
      service.registerWorkflow(
        buildSampleWorkflow({
          defaultMaxAttempts: 1,
          steps: [
            {
              stepKey: 'slow_step',
              executorType: 'deterministic',
              timeoutMs: 25,
              inputSchema: z.any(),
              outputSchema: z.any(),
              execute: async (_input, ctx) =>
                new Promise((resolve) => {
                  const t = setTimeout(() => resolve({ done: true }), 200);
                  t.unref?.();
                  ctx.signal.addEventListener('abort', () => clearTimeout(t), {
                    once: true,
                  });
                }),
            },
          ],
        }),
      );

      const { run } = await service.startOrDeduplicateRun({
        workflowId: 'munchen.venue-scout',
      });

      const result = await service.claimAndExecuteRun(run.id);

      expect(result.terminalFailure).toBe(true);
      expect(result.run.terminalErrorCategory).toBe('timeout');
    });
  });

  describe('replayRun', () => {
    it('copies only succeeded checkpoints strictly before fromStepKey with null idempotencyKey', async () => {
      service.registerWorkflow(buildSampleWorkflow());
      const { run: parentRun } = await service.startOrDeduplicateRun({
        workflowId: 'munchen.venue-scout',
        windowKey: '2026-W49',
        env: 'prod',
        inputSummary: { venueSlug: 'cats-cradle' },
      });

      await service.claimAndExecuteRun(parentRun.id);

      const childRun = await service.replayRun(parentRun.id, {
        fromStepKey: 'normalize_events',
        dryRun: true,
        initiatedByUserId: 7,
        initiatedByPrincipal: 'admin@nido.events',
      });

      expect(childRun.parentRunId).toBe(parentRun.id);
      expect(childRun.idempotencyKey).toBeNull();
      expect(childRun.status).toBe('queued');
      expect(childRun.initiatedByUserId).toBe(7);
      expect(childRun.initiatedByPrincipal).toBe('admin@nido.events');
      expect(Object.keys(childRun.stepCheckpoints)).toEqual(['fetch_calendar']);
      expect(childRun.inputSummary).toMatchObject({
        venueSlug: 'cats-cradle',
        dryRun: true,
      });
    });

    it('rejects unknown fromStepKey or missing parent run', async () => {
      service.registerWorkflow(buildSampleWorkflow());

      await expect(
        service.replayRun('00000000-0000-4000-8000-999999999999'),
      ).rejects.toThrow(NotFoundException);

      const { run: parentRun } = await service.startOrDeduplicateRun({
        workflowId: 'munchen.venue-scout',
      });

      await expect(
        service.replayRun(parentRun.id, { fromStepKey: 'does_not_exist' }),
      ).rejects.toThrow(BadRequestException);
    });
  });
});
