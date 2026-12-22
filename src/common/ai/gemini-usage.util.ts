import {
  type AgentMeasuredNumberOrUnavailable,
  type AgentUsageTotals,
  createUnavailableAgentUsageTotals,
} from '../../contracts/agent-ops.contract';

export const GOOGLE_GEMINI_PROVIDER = 'google-gemini';

/**
 * Subset of Gemini / Vertex / ADK `usageMetadata` fields observed across
 * `@google/genai`, `@google/adk`, and REST `generateContent` responses.
 */
export interface GeminiUsageMetadataLike {
  promptTokenCount?: number | null;
  candidatesTokenCount?: number | null;
  totalTokenCount?: number | null;
  thoughtsTokenCount?: number | null;
  cachedContentTokenCount?: number | null;
  prompt_token_count?: number | null;
  candidates_token_count?: number | null;
  total_token_count?: number | null;
  thoughts_token_count?: number | null;
  cached_content_token_count?: number | null;
}

interface ModelPricingPerMillionUsd {
  inputUsdPerMillion: number;
  cachedInputUsdPerMillion: number;
  outputUsdPerMillion: number;
}

/**
 * Conservative reference pricing per 1M tokens (USD) for Gemini models used in Nido.
 * Cached input tokens receive Gemini's standard 75% discount (25% of standard input rate).
 * Models outside this table preserve exact token counts while marking cost `'unavailable'`.
 */
const GEMINI_MODEL_PRICING: ReadonlyArray<{
  match: (normalizedModel: string) => boolean;
  pricing: ModelPricingPerMillionUsd;
}> = [
  {
    match: (m) => m.includes('flash-lite'),
    pricing: {
      inputUsdPerMillion: 0.1,
      cachedInputUsdPerMillion: 0.025,
      outputUsdPerMillion: 0.4,
    },
  },
  {
    match: (m) => m.includes('flash'),
    pricing: {
      inputUsdPerMillion: 0.3,
      cachedInputUsdPerMillion: 0.075,
      outputUsdPerMillion: 2.5,
    },
  },
  {
    match: (m) => m.includes('pro'),
    pricing: {
      inputUsdPerMillion: 1.25,
      cachedInputUsdPerMillion: 0.3125,
      outputUsdPerMillion: 10.0,
    },
  },
];

function toFiniteNonNegative(value: unknown): number | undefined {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0) {
    return undefined;
  }
  return value;
}

function roundUsd(value: number): number {
  return Math.round(value * 1_000_000) / 1_000_000;
}

function resolveModelPricing(
  modelName?: string,
): ModelPricingPerMillionUsd | undefined {
  const normalized = modelName
    ?.trim()
    .toLowerCase()
    .replace(/^models\//, '');
  if (!normalized) {
    return undefined;
  }
  return GEMINI_MODEL_PRICING.find((entry) => entry.match(normalized))?.pricing;
}

/**
 * Deterministic zero-usage totals for workflows/steps that invoked no AI model.
 */
export function createZeroAgentUsageTotals(extras?: {
  modelName?: string;
  provider?: string;
}): AgentUsageTotals {
  return {
    inputTokens: 0,
    outputTokens: 0,
    totalTokens: 0,
    estimatedCostUsd: 0,
    ...(extras?.modelName ? { modelName: extras.modelName } : {}),
    ...(extras?.provider ? { provider: extras.provider } : {}),
  };
}

/**
 * Extracts normalized `AgentUsageTotals` from Gemini REST, `@google/genai`, or
 * `@google/adk` `usageMetadata`. Returns `'unavailable'` fields when telemetry is absent.
 */
export function extractGeminiUsageTotals(
  usageMetadata: GeminiUsageMetadataLike | null | undefined,
  modelName?: string,
): AgentUsageTotals {
  const normalizedModel =
    modelName?.trim().replace(/^models\//, '') || undefined;

  if (!usageMetadata || typeof usageMetadata !== 'object') {
    return createUnavailableAgentUsageTotals({
      modelName: normalizedModel,
      provider: GOOGLE_GEMINI_PROVIDER,
    });
  }

  const promptTokens = toFiniteNonNegative(
    usageMetadata.promptTokenCount ?? usageMetadata.prompt_token_count,
  );
  const candidatesTokens = toFiniteNonNegative(
    usageMetadata.candidatesTokenCount ?? usageMetadata.candidates_token_count,
  );
  const thoughtsTokens = toFiniteNonNegative(
    usageMetadata.thoughtsTokenCount ?? usageMetadata.thoughts_token_count,
  );
  const rawTotalTokens = toFiniteNonNegative(
    usageMetadata.totalTokenCount ?? usageMetadata.total_token_count,
  );
  const rawCachedTokens = toFiniteNonNegative(
    usageMetadata.cachedContentTokenCount ??
      usageMetadata.cached_content_token_count,
  );

  const hasAnyMetric =
    promptTokens !== undefined ||
    candidatesTokens !== undefined ||
    thoughtsTokens !== undefined ||
    rawTotalTokens !== undefined ||
    rawCachedTokens !== undefined;

  if (!hasAnyMetric) {
    return createUnavailableAgentUsageTotals({
      modelName: normalizedModel,
      provider: GOOGLE_GEMINI_PROVIDER,
    });
  }

  const inputTokens: AgentMeasuredNumberOrUnavailable =
    promptTokens !== undefined ? promptTokens : 'unavailable';

  const cachedInputTokens: number | undefined =
    rawCachedTokens !== undefined
      ? typeof inputTokens === 'number'
        ? Math.min(rawCachedTokens, inputTokens)
        : rawCachedTokens
      : undefined;

  const outputTokens: AgentMeasuredNumberOrUnavailable =
    candidatesTokens !== undefined || thoughtsTokens !== undefined
      ? (candidatesTokens ?? 0) + (thoughtsTokens ?? 0)
      : 'unavailable';

  const totalTokens: AgentMeasuredNumberOrUnavailable =
    rawTotalTokens !== undefined
      ? rawTotalTokens
      : typeof inputTokens === 'number' && typeof outputTokens === 'number'
        ? inputTokens + outputTokens
        : 'unavailable';

  const pricing = resolveModelPricing(normalizedModel);
  let estimatedCostUsd: AgentMeasuredNumberOrUnavailable = 'unavailable';

  if (
    pricing &&
    typeof inputTokens === 'number' &&
    typeof outputTokens === 'number'
  ) {
    const cachedTokensForPricing = cachedInputTokens ?? 0;
    const uncachedInputTokens = Math.max(
      0,
      inputTokens - cachedTokensForPricing,
    );
    estimatedCostUsd = roundUsd(
      (uncachedInputTokens / 1_000_000) * pricing.inputUsdPerMillion +
        (cachedTokensForPricing / 1_000_000) *
          pricing.cachedInputUsdPerMillion +
        (outputTokens / 1_000_000) * pricing.outputUsdPerMillion,
    );
  }

  return {
    inputTokens,
    outputTokens,
    totalTokens,
    estimatedCostUsd,
    ...(cachedInputTokens !== undefined ? { cachedInputTokens } : {}),
    ...(normalizedModel ? { modelName: normalizedModel } : {}),
    provider: GOOGLE_GEMINI_PROVIDER,
  };
}

function sumMeasuredOrUnavailable(
  a: AgentMeasuredNumberOrUnavailable,
  b: AgentMeasuredNumberOrUnavailable,
  roundToUsd = false,
): AgentMeasuredNumberOrUnavailable {
  if (typeof a !== 'number' || typeof b !== 'number') {
    return 'unavailable';
  }
  const sum = a + b;
  return roundToUsd ? roundUsd(sum) : sum;
}

/**
 * Merges two `AgentUsageTotals` records across sequential steps or streamed ADK events.
 * Preserves `'unavailable'` semantics without coercing unknown telemetry to 0.
 */
export function mergeAgentUsageTotals(
  a: AgentUsageTotals | null | undefined,
  b: AgentUsageTotals | null | undefined,
): AgentUsageTotals {
  if (!a && !b) {
    return createUnavailableAgentUsageTotals();
  }
  if (!a) {
    return { ...b! };
  }
  if (!b) {
    return { ...a };
  }

  const modelName =
    a.modelName && b.modelName
      ? a.modelName === b.modelName
        ? a.modelName
        : 'mixed'
      : (b.modelName ?? a.modelName);

  const provider =
    a.provider && b.provider
      ? a.provider === b.provider
        ? a.provider
        : 'mixed'
      : (b.provider ?? a.provider);

  let cachedInputTokens: AgentMeasuredNumberOrUnavailable | undefined;
  if (a.cachedInputTokens !== undefined || b.cachedInputTokens !== undefined) {
    const aUnavailable =
      a.cachedInputTokens === 'unavailable' ||
      (a.cachedInputTokens === undefined && a.inputTokens === 'unavailable');
    const bUnavailable =
      b.cachedInputTokens === 'unavailable' ||
      (b.cachedInputTokens === undefined && b.inputTokens === 'unavailable');

    if (aUnavailable || bUnavailable) {
      cachedInputTokens = 'unavailable';
    } else {
      cachedInputTokens =
        (typeof a.cachedInputTokens === 'number' ? a.cachedInputTokens : 0) +
        (typeof b.cachedInputTokens === 'number' ? b.cachedInputTokens : 0);
    }
  }

  return {
    inputTokens: sumMeasuredOrUnavailable(a.inputTokens, b.inputTokens),
    outputTokens: sumMeasuredOrUnavailable(a.outputTokens, b.outputTokens),
    totalTokens: sumMeasuredOrUnavailable(a.totalTokens, b.totalTokens),
    estimatedCostUsd: sumMeasuredOrUnavailable(
      a.estimatedCostUsd,
      b.estimatedCostUsd,
      true,
    ),
    ...(cachedInputTokens !== undefined ? { cachedInputTokens } : {}),
    ...(modelName ? { modelName } : {}),
    ...(provider ? { provider } : {}),
  };
}

/**
 * Computes prompt cache hit percentage (0-100, 1 decimal place, clamped to 100)
 * when both `inputTokens` (> 0) and `cachedInputTokens` are measured finite numbers.
 */
export function computeCacheHitPercent(
  usage:
    | Pick<AgentUsageTotals, 'inputTokens' | 'cachedInputTokens'>
    | null
    | undefined,
): number | null {
  if (!usage) {
    return null;
  }
  const { inputTokens, cachedInputTokens } = usage;
  if (
    typeof inputTokens !== 'number' ||
    !Number.isFinite(inputTokens) ||
    inputTokens <= 0 ||
    typeof cachedInputTokens !== 'number' ||
    !Number.isFinite(cachedInputTokens) ||
    cachedInputTokens < 0
  ) {
    return null;
  }

  return Math.min(
    100,
    Math.round((cachedInputTokens / inputTokens) * 1000) / 10,
  );
}
