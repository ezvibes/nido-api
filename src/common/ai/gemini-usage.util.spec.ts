import {
  computeCacheHitPercent,
  createZeroAgentUsageTotals,
  extractGeminiUsageTotals,
  GOOGLE_GEMINI_PROVIDER,
  mergeAgentUsageTotals,
} from './gemini-usage.util';

const INTRO_2026_DATE = new Date('2026-12-22T00:00:00.000Z');
const STANDARD_2027_DATE = new Date('2027-01-01T00:00:00.000Z');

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

    it('computes published 2026 standard rates for gemini-3.6-flash and gemini-3.8-flash with 90% cache discount', () => {
      const cached50Pct = extractGeminiUsageTotals(
        {
          promptTokenCount: 1_000_000,
          cachedContentTokenCount: 500_000,
          candidatesTokenCount: 0,
          totalTokenCount: 1_000_000,
        },
        'gemini-3.6-flash',
        { asOf: INTRO_2026_DATE },
      );

      // Uncached: 500k * $0.75/1M = $0.375
      // Cached:   500k * $0.075/1M = $0.0375
      // Total = $0.4125
      expect(cached50Pct).toEqual({
        inputTokens: 1_000_000,
        cachedInputTokens: 500_000,
        outputTokens: 0,
        totalTokens: 1_000_000,
        estimatedCostUsd: 0.4125,
        modelName: 'gemini-3.6-flash',
        provider: GOOGLE_GEMINI_PROVIDER,
      });

      const flash38 = extractGeminiUsageTotals(
        {
          promptTokenCount: 1_000,
          candidatesTokenCount: 400,
          thoughtsTokenCount: 100,
          totalTokenCount: 1_500,
        },
        'models/gemini-3.8-flash',
        { asOf: INTRO_2026_DATE },
      );

      // (1000/1e6)*0.75 + (500/1e6)*3.75 = 0.00075 + 0.001875 = 0.002625
      expect(flash38).toEqual({
        inputTokens: 1_000,
        outputTokens: 500,
        totalTokens: 1_500,
        estimatedCostUsd: 0.002625,
        modelName: 'gemini-3.8-flash',
        provider: GOOGLE_GEMINI_PROVIDER,
      });
    });

    it('switches gemini-3.6-flash and gemini-3.8-flash to published 2027 standard rates starting 2027-01-01', () => {
      const flash36 = extractGeminiUsageTotals(
        {
          promptTokenCount: 1_000_000,
          cachedContentTokenCount: 500_000,
          candidatesTokenCount: 0,
          totalTokenCount: 1_000_000,
        },
        'gemini-3.6-flash',
        { asOf: STANDARD_2027_DATE },
      );
      // Uncached: 500k * $1.50/1M = $0.75; Cached: 500k * $0.15/1M = $0.075 => $0.825
      expect(flash36.estimatedCostUsd).toBe(0.825);

      const flash38 = extractGeminiUsageTotals(
        {
          promptTokenCount: 10_000,
          cachedContentTokenCount: 8_000,
          candidatesTokenCount: 1_000,
        },
        'gemini-3.8-flash',
        { asOf: STANDARD_2027_DATE },
      );
      // Uncached: 2k * 1.5/1e6 = 0.003; Cached: 8k * 0.15/1e6 = 0.0012; Output: 1k * 7.5/1e6 = 0.0075 => 0.0117
      expect(flash38.estimatedCostUsd).toBe(0.0117);
    });

    it('computes explicit rates for gemini-2.5-flash, gemini-2.5-flash-lite, and tiered gemini-2.5-pro', () => {
      const flash25 = extractGeminiUsageTotals(
        {
          promptTokenCount: 10_000,
          cachedContentTokenCount: 8_000,
          candidatesTokenCount: 1_000,
        },
        'gemini-2.5-flash',
      );
      // Uncached: 2k * 0.30/1e6 = 0.0006; Cached: 8k * 0.03/1e6 = 0.00024; Output: 1k * 2.5/1e6 = 0.0025 => 0.00334
      expect(flash25.estimatedCostUsd).toBe(0.00334);

      const flashLite = extractGeminiUsageTotals(
        {
          prompt_token_count: 10_000,
          cached_content_token_count: 10_000,
          candidates_token_count: 1_000,
        },
        'gemini-2.5-flash-lite',
      );
      // Cached: 10k * 0.01/1e6 = 0.0001; Output: 1k * 0.40/1e6 = 0.0004 => 0.0005
      expect(flashLite.cachedInputTokens).toBe(10_000);
      expect(flashLite.estimatedCostUsd).toBe(0.0005);

      const proShort = extractGeminiUsageTotals(
        {
          prompt_token_count: 4_000,
          cached_content_token_count: 2_000,
          candidates_token_count: 500,
        },
        'gemini-2.5-pro',
      );
      // <= 200k tier: Uncached 2k * 1.25/1e6 (0.0025) + Cached 2k * 0.125/1e6 (0.00025) + Output 500 * 10/1e6 (0.005) = 0.00775
      expect(proShort.cachedInputTokens).toBe(2_000);
      expect(proShort.estimatedCostUsd).toBe(0.00775);

      const proLong = extractGeminiUsageTotals(
        {
          promptTokenCount: 250_000,
          cachedContentTokenCount: 100_000,
          candidatesTokenCount: 1_000,
        },
        'gemini-2.5-pro',
      );
      // > 200k tier: Uncached 150k * 2.5/1e6 (0.375) + Cached 100k * 0.25/1e6 (0.025) + Output 1k * 15/1e6 (0.015) = 0.415
      expect(proLong.estimatedCostUsd).toBe(0.415);
    });

    it('returns estimatedCostUsd unavailable for unlisted models (no fuzzy substring guessing) and non-Gemini providers', () => {
      for (const unmappedModel of [
        'gemini-flash-latest',
        'gemini-3.9-flash',
        'gemini-4-neon',
        'custom-pro-model',
        'gpt-5',
      ]) {
        const totals = extractGeminiUsageTotals(
          {
            promptTokenCount: 1_000,
            cachedContentTokenCount: 500,
            candidatesTokenCount: 250,
            totalTokenCount: 1_250,
          },
          unmappedModel,
          { asOf: INTRO_2026_DATE },
        );

        expect(totals).toEqual({
          inputTokens: 1_000,
          cachedInputTokens: 500,
          outputTokens: 250,
          totalTokens: 1_250,
          estimatedCostUsd: 'unavailable',
          modelName: unmappedModel,
          provider: GOOGLE_GEMINI_PROVIDER,
        });
      }

      const customProvider = extractGeminiUsageTotals(
        {
          promptTokenCount: 1_000,
          cachedContentTokenCount: 500,
          candidatesTokenCount: 250,
        },
        'gemini-3.6-flash',
        { provider: 'vertex-custom', asOf: INTRO_2026_DATE },
      );
      expect(customProvider.estimatedCostUsd).toBe('unavailable');
      expect(customProvider.provider).toBe('vertex-custom');
      expect(customProvider.inputTokens).toBe(1_000);
      expect(customProvider.cachedInputTokens).toBe(500);
    });

    it('clamps cachedContentTokenCount when it exceeds promptTokenCount', () => {
      const totals = extractGeminiUsageTotals(
        {
          promptTokenCount: 1_000,
          cachedContentTokenCount: 1_500,
          candidatesTokenCount: 200,
        },
        'gemini-3.6-flash',
        { asOf: INTRO_2026_DATE },
      );

      // Clamped to 1,000 cached + 0 uncached: 1,000*0.075/1e6 (0.000075) + 200*3.75/1e6 (0.00075) = 0.000825
      expect(totals.cachedInputTokens).toBe(1_000);
      expect(totals.estimatedCostUsd).toBe(0.000825);
    });

    it('omits cachedInputTokens when not present in usageMetadata', () => {
      const totals = extractGeminiUsageTotals(
        {
          promptTokenCount: 1_000,
          candidatesTokenCount: 200,
        },
        'gemini-3.6-flash',
        { asOf: INTRO_2026_DATE },
      );
      expect('cachedInputTokens' in totals).toBe(false);
    });
  });

  describe('mergeAgentUsageTotals', () => {
    it('sums numeric totals accurately across steps', () => {
      const a = extractGeminiUsageTotals(
        {
          promptTokenCount: 1_000,
          candidatesTokenCount: 200,
          totalTokenCount: 1_200,
        },
        'gemini-3.6-flash',
        { asOf: INTRO_2026_DATE },
      );
      const b = extractGeminiUsageTotals(
        {
          promptTokenCount: 500,
          candidatesTokenCount: 300,
          totalTokenCount: 800,
        },
        'gemini-3.6-flash',
        { asOf: INTRO_2026_DATE },
      );

      const merged = mergeAgentUsageTotals(a, b);
      // 1500*0.75/1e6 (0.001125) + 500*3.75/1e6 (0.001875) = 0.003
      expect(merged).toEqual({
        inputTokens: 1_500,
        outputTokens: 500,
        totalTokens: 2_000,
        estimatedCostUsd: 0.003,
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
        { asOf: INTRO_2026_DATE },
      );
      const turn2Cached = extractGeminiUsageTotals(
        {
          promptTokenCount: 4_500,
          cachedContentTokenCount: 3_600,
          candidatesTokenCount: 300,
        },
        'gemini-3.6-flash',
        { asOf: INTRO_2026_DATE },
      );
      const turn3Cached = extractGeminiUsageTotals(
        {
          promptTokenCount: 5_000,
          cachedContentTokenCount: 4_200,
          candidatesTokenCount: 400,
        },
        'gemini-3.6-flash',
        { asOf: INTRO_2026_DATE },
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
        { asOf: INTRO_2026_DATE },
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
          promptTokenCount: 1_000,
          candidatesTokenCount: 200,
          totalTokenCount: 1_200,
        },
        'gemini-3.6-flash',
        { asOf: INTRO_2026_DATE },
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
