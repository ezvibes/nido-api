import { z } from 'zod';
import type { AgentUsageTotals } from './agent-ops.contract';

/**
 * Bounded trigger origins for workflow runs.
 */
export const WorkflowTriggerTypeSchema = z.enum([
  'cron',
  'manual',
  'webhook',
  'event',
]);

export type WorkflowTriggerType = z.infer<typeof WorkflowTriggerTypeSchema>;

/**
 * Bounded execution modes for workflow runs and individual steps.
 */
export const StepExecutorTypeSchema = z.enum([
  'deterministic',
  'hybrid',
  'agent',
]);

export type StepExecutorType = z.infer<typeof StepExecutorTypeSchema>;

/**
 * Human-in-the-loop approval gate policy for a workflow definition.
 */
export const ApprovalGatePolicySchema = z.enum([
  'none',
  'required_before_external_staging',
  'required_before_publish',
]);

export type ApprovalGatePolicy = z.infer<typeof ApprovalGatePolicySchema>;

/**
 * Bounded error taxonomy for workflow step execution failures.
 * Retryable categories allow Cloud Tasks exponential backoff retries;
 * terminal categories halt retries and emit an ALERT escalation log.
 */
export const WorkflowErrorCategorySchema = z.enum([
  'transient_network',
  'rate_limited',
  'upstream_unavailable',
  'timeout',
  'schema_validation',
  'auth_forbidden',
  'invariant_violation',
  'persistence_error',
]);

export type WorkflowErrorCategory = z.infer<typeof WorkflowErrorCategorySchema>;

export const RETRYABLE_WORKFLOW_ERROR_CATEGORIES: ReadonlySet<WorkflowErrorCategory> =
  new Set([
    'transient_network',
    'rate_limited',
    'upstream_unavailable',
    'timeout',
  ]);

export function isRetryableErrorCategory(
  category: WorkflowErrorCategory,
): boolean {
  return RETRYABLE_WORKFLOW_ERROR_CATEGORIES.has(category);
}

/**
 * Immutable reference to an external or stored artifact produced/consumed by a step.
 */
export const ArtifactRefSchema = z
  .object({
    kind: z.string().min(1).max(64),
    uri: z.string().min(1).max(2048),
    sha256: z
      .string()
      .regex(/^[a-fA-F0-9]{64}$/, 'sha256 must be 64 hex chars'),
    retrievedAt: z.string().datetime(),
  })
  .strict();

export type ArtifactRef = z.infer<typeof ArtifactRefSchema>;

/**
 * Per-step persisted checkpoint stored in `agent_runs.step_checkpoints[stepKey]`.
 */
export const StepCheckpointSchema = z
  .object({
    status: z.enum(['succeeded', 'failed', 'skipped']),
    completedAt: z.string().datetime(),
    durationMs: z.number().nonnegative(),
    aiInvoked: z.boolean(),
    fallbackUsed: z.boolean(),
    output: z.unknown().optional(),
    errorCategory: WorkflowErrorCategorySchema.optional(),
  })
  .strict();

export type StepCheckpoint = z.infer<typeof StepCheckpointSchema>;

/**
 * Strict payload accepted by `POST /internal/workflows/execute-step` (Cloud Tasks / OIDC).
 */
export const WorkflowWorkerPayloadSchema = z
  .object({
    runId: z.string().uuid(),
    fromStepKey: z.string().min(1).max(64).optional(),
    dryRun: z.boolean().optional(),
  })
  .strict();

export type WorkflowWorkerPayload = z.infer<typeof WorkflowWorkerPayloadSchema>;

/**
 * Strict body accepted by `POST /admin/agents/ops/runs/:id/replay`.
 */
export const ReplayWorkflowRunBodySchema = z
  .object({
    fromStepKey: z.string().min(1).max(64).optional(),
    dryRun: z.boolean().optional(),
  })
  .strict();

export type ReplayWorkflowRunBody = z.infer<typeof ReplayWorkflowRunBodySchema>;

/**
 * Execution context passed into each workflow step.
 */
export interface WorkflowStepContext {
  runId: string;
  workflowId: string;
  workflowVersion: string;
  windowKey: string | null;
  triggerType: WorkflowTriggerType;
  dryRun: boolean;
  attemptCount: number;
  signal: AbortSignal;
  priorOutputs: Readonly<Record<string, unknown>>;
  recordUsage: (usage: AgentUsageTotals) => void;
  markAiInvoked: () => void;
  markFallbackUsed: () => void;
  reportItemCounts: (counts: { itemsIn?: number; itemsOut?: number }) => void;
}

/**
 * Typed contract for a single deterministic, hybrid, or agent step inside a workflow.
 */
export interface WorkflowStepContract<TIn = unknown, TOut = unknown> {
  stepKey: string;
  description?: string;
  executorType: StepExecutorType;
  timeoutMs: number;
  inputSchema: z.ZodType<TIn>;
  outputSchema: z.ZodType<TOut>;
  execute: (input: TIn, ctx: WorkflowStepContext) => Promise<TOut>;
}

/**
 * Declarative workflow definition registered with `WorkflowRunnerService`.
 */
export interface WorkflowDefinition {
  workflowId: string;
  workflowVersion: string;
  agentKey: string;
  defaultExecutorType?: StepExecutorType;
  approvalGatePolicy: ApprovalGatePolicy;
  defaultMaxAttempts?: number;
  leaseDurationMs?: number;
  steps: readonly WorkflowStepContract<any, any>[];
}

/**
 * Typed error carrying a bounded `WorkflowErrorCategory` for retry/escalation decisions.
 */
export class WorkflowStepExecutionError extends Error {
  readonly category: WorkflowErrorCategory;
  readonly stepKey?: string;
  readonly details?: Record<string, unknown>;

  constructor(
    category: WorkflowErrorCategory,
    message: string,
    options?: {
      stepKey?: string;
      details?: Record<string, unknown>;
      cause?: unknown;
    },
  ) {
    super(message);
    this.name = 'WorkflowStepExecutionError';
    this.category = category;
    this.stepKey = options?.stepKey;
    this.details = options?.details;
    if (options?.cause !== undefined) {
      (this as Error & { cause?: unknown }).cause = options.cause;
    }
    Object.setPrototypeOf(this, new.target.prototype);
  }
}
