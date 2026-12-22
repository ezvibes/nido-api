import {
  computeCacheHitPercent,
  createZeroAgentUsageTotals,
  extractGeminiUsageTotals,
  GOOGLE_GEMINI_PROVIDER,
  mergeAgentUsageTotals,
} from './gemini-usage.util';

describe('gemini-usage.util', () => {
  describe('createZeroAgentUsageTotals', () => {
    it('returns explicit zero totals for deterministic runs', () => {
      expect(createZeroAgentUsageTotals()).toEqual({
        inputTokens: 0,
        outputTokens: 0,
        totalTokens: 0,
        estimatedCostUsd: 0,
      });
    });

    it('preserves optional modelName and provider', () => {
      expect(
        createZeroAgentUsageTotals({
          modelName: 'none',
          provider: 'deterministic',
        }),
      ).toEqual({
        inputTokens: 0,
        outputTokens: 0,
        totalTokens: 0,
        estimatedCostUsd: 0,
        modelName: 'none',
        provider: 'deterministic',
      });
    });
  });

  describe('extractGeminiUsageTotals', () => {
    it('returns unavailable totals when usageMetadata is missing', () => {
      expect(extractGeminiUsageTotals(undefined, 'gemini-3.6-flash')).toEqual({
        inputTokens: 'unavailable',
        outputTokens: 'unavailable',
        totalTokens: 'unavailable',
        estimatedCostUsd: 'unavailable',
        modelName: 'gemini-3.6-flash',
        provider: GOOGLE_GEMINI_PROVIDER,
      });
    });

    it('extracts token counts and computes USD cost for Gemini Flash models', () => {
      const totals = extractGeminiUsageTotals(
        {
          promptTokenCount: 1000,
          candidatesTokenCount: 400,
          thoughtsTokenCount: 100,
          totalTokenCount: 1500,
        },
        'models/gemini-3.8-flash',
      );

      expect(totals).toEqual({
        inputTokens: 1000,
        outputTokens: 500,
        totalTokens: 1500,
        // (1000/1e6)*0.3 + (500/1e6)*2.5 = 0.0003 + 0.00125 = 0.00155
        estimatedCostUsd: 0.00155,
        modelName: 'gemini-3.8-flash',
        provider: GOOGLE_GEMINI_PROVIDER,
      });
    });

    it('supports snake_case metadata fields and computes pro pricing', () => {
      const totals = extractGeminiUsageTotals(
        {
          prompt_token_count: 2000,
          candidates_token_count: 1000,
        },
        'gemini-2.5-pro',
      );

      expect(totals).toEqual({
        inputTokens: 2000,
        outputTokens: 1000,
        totalTokens: 3000,
        // (2000/1e6)*1.25 + (1000/1e6)*10.0 = 0.0025 + 0.01 = 0.0125
        estimatedCostUsd: 0.0125,
        modelName: 'gemini-2.5-pro',
        provider: GOOGLE_GEMINI_PROVIDER,
      });
    });

    it('marks estimatedCostUsd unavailable for unrecognized model names', () => {
      const totals = extractGeminiUsageTotals(
        {
          promptTokenCount: 500,
          candidatesTokenCount: 250,
          totalTokenCount: 750,
        },
        'custom-experimental-model',
      );

      expect(totals).toEqual({
        inputTokens: 500,
        outputTokens: 250,
        totalTokens: 750,
        estimatedCostUsd: 'unavailable',
        modelName: 'custom-experimental-model',
        provider: GOOGLE_GEMINI_PROVIDER,
      });
    });

    it('extracts camelCase cachedContentTokenCount and applies 75% input cache discount for Flash', () => {
      const totals = extractGeminiUsageTotals(
        {
          promptTokenCount: 10_000,
          cachedContentTokenCount: 8_000,
          candidatesTokenCount: 1_000,
          totalTokenCount: 11_000,
        },
        'gemini-3.6-flash',
      );

      // Uncached input: 2,000 * 0.30 / 1e6 = 0.0006
      // Cached input:   8,000 * 0.075 / 1e6 = 0.0006
      // Output:         1,000 * 2.50 / 1e6 = 0.0025
      // Total = 0.0037
      expect(totals).toEqual({
        inputTokens: 10_000,
        cachedInputTokens: 8_000,
        outputTokens: 1_000,
        totalTokens: 11_000,
        estimatedCostUsd: 0.0037,
        modelName: 'gemini-3.6-flash',
        provider: GOOGLE_GEMINI_PROVIDER,
      });
    });

    it('supports snake_case cached_content_token_count across flash-lite and pro tiers', () => {
      const flashLite = extractGeminiUsageTotals(
        {
          prompt_token_count: 10_000,
          cached_content_token_count: 10_000,
          candidates_token_count: 1_000,
        },
        'gemini-2.5-flash-lite',
      );
      // Cached input: 10,000 * 0.025 / 1e6 = 0.00025
      // Output:        1,000 * 0.40  / 1e6 = 0.0004
      // Total = 0.00065
      expect(flashLite.cachedInputTokens).toBe(10_000);
      expect(flashLite.estimatedCostUsd).toBe(0.00065);

      const pro = extractGeminiUsageTotals(
        {
          prompt_token_count: 4_000,
          cached_content_token_count: 2_000,
          candidates_token_count: 500,
        },
        'gemini-2.5-pro',
      );
      // Uncached: 2,000 * 1.25 / 1e6 = 0.0025
      // Cached:   2,000 * 0.3125 / 1e6 = 0.000625
      // Output:     500 * 10.0 / 1e6 = 0.005
      // Total = 0.008125
      expect(pro.cachedInputTokens).toBe(2_000);
      expect(pro.estimatedCostUsd).toBe(0.008125);
    });

    it('clamps cachedContentTokenCount when it exceeds promptTokenCount', () => {
      const totals = extractGeminiUsageTotals(
        {
          promptTokenCount: 1_000,
          cachedContentTokenCount: 1_500,
          candidatesTokenCount: 200,
        },
        'gemini-3.6-flash',
      );

      // Clamped to 1,000 cached + 0 uncached: 1,000*0.075/1e6 + 200*2.5/1e6 = 0.000075 + 0.0005 = 0.000575
      expect(totals.cachedInputTokens).toBe(1_000);
      expect(totals.estimatedCostUsd).toBe(0.000575);
    });

    it('omits cachedInputTokens when not present in usageMetadata', () => {
      const totals = extractGeminiUsageTotals(
        {
          promptTokenCount: 1_000,
          candidatesTokenCount: 200,
        },
        'gemini-3.6-flash',
      );
      expect('cachedInputTokens' in totals).toBe(false);
    });
  });

  describe('mergeAgentUsageTotals', () => {
    it('sums numeric totals accurately across steps', () => {
      const a = extractGeminiUsageTotals(
        {
          promptTokenCount: 1000,
          candidatesTokenCount: 200,
          totalTokenCount: 1200,
        },
        'gemini-3.6-flash',
      );
      const b = extractGeminiUsageTotals(
        {
          promptTokenCount: 500,
          candidatesTokenCount: 300,
          totalTokenCount: 800,
        },
        'gemini-3.6-flash',
      );

      const merged = mergeAgentUsageTotals(a, b);
      expect(merged).toEqual({
        inputTokens: 1500,
        outputTokens: 500,
        totalTokens: 2000,
        estimatedCostUsd: 0.0017,
        modelName: 'gemini-3.6-flash',
        provider: GOOGLE_GEMINI_PROVIDER,
      });
      expect('cachedInputTokens' in merged).toBe(false);
    });

    it('sums cachedInputTokens across cached and uncached sequential turns', () => {
      const turn1Uncached = extractGeminiUsageTotals(
        {
          promptTokenCount: 4_000,
          candidatesTokenCount: 200,
        },
        'gemini-3.6-flash',
      );
      const turn2Cached = extractGeminiUsageTotals(
        {
          promptTokenCount: 4_500,
          cachedContentTokenCount: 3_600,
          candidatesTokenCount: 300,
        },
        'gemini-3.6-flash',
      );
      const turn3Cached = extractGeminiUsageTotals(
        {
          promptTokenCount: 5_000,
          cachedContentTokenCount: 4_200,
          candidatesTokenCount: 400,
        },
        'gemini-3.6-flash',
      );

      const afterTurn2 = mergeAgentUsageTotals(turn1Uncached, turn2Cached);
      expect(afterTurn2.cachedInputTokens).toBe(3_600);
      expect(afterTurn2.inputTokens).toBe(8_500);

      const afterTurn3 = mergeAgentUsageTotals(afterTurn2, turn3Cached);
      expect(afterTurn3.cachedInputTokens).toBe(7_800);
      expect(afterTurn3.inputTokens).toBe(13_500);
    });

    it('propagates unavailable for cachedInputTokens when either turn is unavailable', () => {
      const cached = extractGeminiUsageTotals(
        {
          promptTokenCount: 2_000,
          cachedContentTokenCount: 1_500,
          candidatesTokenCount: 200,
        },
        'gemini-3.6-flash',
      );

      const merged = mergeAgentUsageTotals(cached, {
        ...cached,
        cachedInputTokens: 'unavailable',
      });
      expect(merged.cachedInputTokens).toBe('unavailable');

      // Merging a cached turn with an unavailable turn (omitted cachedInputTokens + inputTokens: 'unavailable')
      const unavailableTurn = extractGeminiUsageTotals(
        null,
        'gemini-3.6-flash',
      );
      const mergedWithUnavailable = mergeAgentUsageTotals(
        cached,
        unavailableTurn,
      );
      expect(mergedWithUnavailable.cachedInputTokens).toBe('unavailable');
      expect(mergedWithUnavailable.inputTokens).toBe('unavailable');
    });

    it('preserves unavailable without coercing unknown telemetry to 0', () => {
      const measured = extractGeminiUsageTotals(
        {
          promptTokenCount: 1000,
          candidatesTokenCount: 200,
          totalTokenCount: 1200,
        },
        'gemini-3.6-flash',
      );
      const unavailable = extractGeminiUsageTotals(null, 'gemini-3.6-flash');

      expect(mergeAgentUsageTotals(measured, unavailable)).toEqual({
        inputTokens: 'unavailable',
        outputTokens: 'unavailable',
        totalTokens: 'unavailable',
        estimatedCostUsd: 'unavailable',
        modelName: 'gemini-3.6-flash',
        provider: GOOGLE_GEMINI_PROVIDER,
      });
    });
  });

  describe('computeCacheHitPercent', () => {
    it('computes rounded 1-decimal percentage and clamps to 100', () => {
      expect(
        computeCacheHitPercent({
          inputTokens: 10_000,
          cachedInputTokens: 8_000,
        }),
      ).toBe(80);
      expect(
        computeCacheHitPercent({
          inputTokens: 3_000,
          cachedInputTokens: 1_000,
        }),
      ).toBe(33.3);
      expect(
        computeCacheHitPercent({
          inputTokens: 1_000,
          cachedInputTokens: 1_500,
        }),
      ).toBe(100);
      expect(
        computeCacheHitPercent({ inputTokens: 1_000, cachedInputTokens: 0 }),
      ).toBe(0);
    });

    it('returns null when usage, inputTokens, or cachedInputTokens are unavailable or zero', () => {
      expect(computeCacheHitPercent(null)).toBeNull();
      expect(computeCacheHitPercent(undefined)).toBeNull();
      expect(
        computeCacheHitPercent({ inputTokens: 0, cachedInputTokens: 0 }),
      ).toBeNull();
      expect(
        computeCacheHitPercent({
          inputTokens: 'unavailable',
          cachedInputTokens: 500,
        }),
      ).toBeNull();
      expect(
        computeCacheHitPercent({
          inputTokens: 1_000,
          cachedInputTokens: 'unavailable',
        }),
      ).toBeNull();
      expect(computeCacheHitPercent({ inputTokens: 1_000 })).toBeNull();
    });
  });
});
