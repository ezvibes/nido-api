import {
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

      expect(mergeAgentUsageTotals(a, b)).toEqual({
        inputTokens: 1500,
        outputTokens: 500,
        totalTokens: 2000,
        estimatedCostUsd: 0.0017,
        modelName: 'gemini-3.6-flash',
        provider: GOOGLE_GEMINI_PROVIDER,
      });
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
});
