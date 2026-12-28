import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';

// Never accept an API origin supplied by the model or a tool argument.
export const DEV_API = 'https://nido-api-6aeoepqmkq-ue.a.run.app';
const week = z.string().regex(/^\d{4}-\d{2}-\d{2}$/).refine((s) => {
  const d = new Date(`${s}T00:00:00Z`);
  return !Number.isNaN(d.valueOf()) && d.toISOString().slice(0, 10) === s && d.getUTCDay() === 2;
}, 'Use an actual Tuesday date, YYYY-MM-DD, in America/New_York');
const note = z.string().trim().max(1200).optional();
const editionInput = z.object({
  windowKey: week,
  dateRangeLabel: z.string().trim().min(1).max(120).optional(),
  weekendRecap: note.describe('Real team-member observations only. Omit if unavailable.'),
  featuredShow: note.describe('Verified feature notes and confirmed lineup; omit speculation.'),
  featuredFestival: note,
}).strict();
const generateInput = editionInput.extend({
  confirmGenerate: z.literal(true).describe('Explicit approval to spend model tokens and create a dev run; not permission to publish or stage.'),
}).strict();
const limit = z.number().int().min(1).max(25).default(10);
const runId = z.string().uuid();

export class NidoApiError extends Error {
  constructor(message, status) { super(message); this.name = 'NidoApiError'; this.status = status; }
}

export function createNidoClient({ token, fetchImpl = globalThis.fetch } = {}) {
  if (typeof token !== 'string' || !token.trim() || /\s/.test(token.trim())) {
    throw new Error('Set NIDO_ADMIN_ID_TOKEN to a valid short-lived dev Firebase admin ID token.');
  }
  const request = async (path, { method = 'GET', body, timeoutMs = 15000 } = {}) => {
    let response;
    try {
      response = await fetchImpl(new URL(path, DEV_API), {
        method, redirect: 'error', signal: AbortSignal.timeout(timeoutMs),
        headers: { Authorization: `Bearer ${token.trim()}`, Accept: 'application/json', ...(body ? { 'Content-Type': 'application/json' } : {}) },
        ...(body ? { body: JSON.stringify(body) } : {}),
      });
    } catch { throw new NidoApiError('Nido request failed or timed out. Check connectivity; do not automatically retry a generation request.'); }
    if (!response.ok) {
      const explanation = response.status === 401 || response.status === 403 ? 'Authentication or admin authorization failed; refresh the dev ID token.' : 'Nido rejected the request; inspect the dev run before retrying.';
      throw new NidoApiError(`${explanation} HTTP ${response.status}.`, response.status);
    }
    try { return await response.json(); } catch { throw new NidoApiError('Nido returned invalid JSON.'); }
  };
  return {
    preview: (input) => request('/api/newsletter/preview-sources', { method: 'POST', body: editionPayload(editionInput.parse(input)) }),
    generate: (input) => {
      const { confirmGenerate: _, ...edition } = generateInput.parse(input);
      return request('/api/newsletter/generate-weekly', { method: 'POST', timeoutMs: 120000, body: editionPayload(edition) });
    },
    preferences: (input) => request(`/api/newsletter/editorial-preferences?windowKey=${encodeURIComponent(week.parse(input.windowKey))}`),
    priorWeek: (input) => request(`/api/newsletter/rundown/prior-week?windowKey=${encodeURIComponent(week.parse(input.windowKey))}`),
    listRuns: (input) => request(`/api/agents/runs?agentKey=firenze&limit=${limit.parse(input.limit)}`),
    getRun: async (input) => {
      const record = await request(`/api/agents/runs/${encodeURIComponent(runId.parse(input.runId))}`);
      if (record?.agentKey !== 'firenze') throw new NidoApiError('Requested run is not a Firenze run.');
      return record;
    },
  };
}

function editionPayload(input) {
  return { ...input, editionType: 'weekly', useDatabase: true, includeJambaseCalendar: false,
    includeGoogleCalendar: false, autoPushToBeehiiv: false };
}

const read = { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: true };
const write = { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: true };
export function createFirenzeMcpServer(client) {
  const server = new McpServer({ name: 'nido-firenze-dev', version: '0.1.0' });
  function register(name, title, description, inputSchema, annotations, fn) {
    server.registerTool(name, { title, description, inputSchema, annotations }, async (input) => {
      try {
        const data = await fn(input);
        return { content: [{ type: 'text', text: JSON.stringify({ environment: 'dev', data }) }] };
      } catch (error) {
        return { isError: true, content: [{ type: 'text', text: error instanceof NidoApiError ? error.message : 'Invalid task input or response. No automatic retry.' }] };
      }
    });
  }
  register('firenze_preview_sources', 'Preview approved source concerts', 'Read the exact approved Nido catalog for a canonical Tuesday edition. Raw external calendar feeds are disabled. No Gemini generation or Beehiiv writes.', editionInput, read, (x) => client.preview(x));
  register('firenze_generate_draft', 'Dispatch Firenze generation only', 'Invoke Nido’s dev ADK/Gemini Firenze agent. Uses approved catalog only, no raw feeds, no Beehiiv staging; creates a run and may incur Gemini cost. Confirm before use; do not retry automatically.', generateInput, write, (x) => client.generate(x));
  register('firenze_get_preferences', 'Get editorial preferences', 'Read Firenze editorial preferences and active team notes for a Tuesday window.', z.object({ windowKey: week }).strict(), read, (x) => client.preferences(x));
  register('firenze_prior_week_rundown', 'Review previous edition', 'Read verified facts, measured and unavailable signals from the preceding edition.', z.object({ windowKey: week }).strict(), read, (x) => client.priorWeek(x));
  register('firenze_list_runs', 'List recent Firenze runs', 'Read recent Firenze run status, metadata and usage. Does not create or replay runs.', z.object({ limit }).strict(), read, (x) => client.listRuns(x));
  register('firenze_get_run', 'Inspect Firenze run', 'Read a Firenze run including existing supervisor trace data; other agents are excluded.', z.object({ runId }).strict(), read, (x) => client.getRun(x));
  return server;
}
