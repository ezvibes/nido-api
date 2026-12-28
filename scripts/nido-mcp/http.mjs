import { WebStandardStreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js';
import { createFirenzeMcpServer, createNidoClient, NidoApiError } from './firenze.mjs';

const MAX_BODY_BYTES = 128 * 1024;
const fail = (status, message, extra = {}) => Response.json({jsonrpc:'2.0',id:null,error:{code:-32000,message}}, {status, headers:{'Cache-Control':'no-store',...extra}});
async function boundedJson(request) {
  const declared = Number(request.headers.get('content-length') ?? 0);
  if (declared > MAX_BODY_BYTES) throw new RangeError();
  const reader = request.body?.getReader();
  if (!reader) throw new SyntaxError();
  const chunks = [];
  let total = 0;
  try {
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > MAX_BODY_BYTES) { await reader.cancel(); throw new RangeError(); }
      chunks.push(value);
    }
    return JSON.parse(Buffer.concat(chunks).toString('utf8'));
  } finally { reader.releaseLock(); }
}

// Transport foundation only. Do not mount publicly until OAuth resource-server
// authorization, deployment, quotas, and live acceptance are independently reviewed.
// Bearer is the caller's short-lived dev Firebase admin ID token, never a shared key.
export async function handleFirenzeHttp(request, {enabled = false, fetchImpl = globalThis.fetch} = {}) {
  if (!enabled || new URL(request.url).pathname !== '/mcp') return fail(404,'Not found');
  if (request.method !== 'POST') return fail(405,'Only stateless POST requests are supported.',{Allow:'POST'});
  if (request.headers.has('origin')) return fail(403,'Browser-origin requests are not enabled.');
  const token = request.headers.get('authorization')?.match(/^Bearer ([^\s]+)$/i)?.[1];
  if (!token) return fail(401,'Firebase admin bearer token required.',{'WWW-Authenticate':'Bearer'});
  if (!/^application\/json(?:\s*;|$)/i.test(request.headers.get('content-type') ?? '')) return fail(415,'Expected application/json.');
  let body;
  try { body = await boundedJson(request); } catch (e) { return fail(e instanceof RangeError ? 413 : 400,'Invalid or oversized JSON request.'); }
  const client = createNidoClient({token, fetchImpl});
  // Reuse Nido's real Firebase/admin authorization, even for MCP initialize/list.
  // Fail closed if upstream is unavailable; do not disclose the upstream error body.
  try { await client.listRuns({limit:1}); } catch (e) {
    const status = e instanceof NidoApiError && [401,403].includes(e.status) ? e.status : 503;
    return fail(status,'Nido admin authorization unavailable or denied.');
  }
  const server = createFirenzeMcpServer(client);
  try {
    const transport = new WebStandardStreamableHTTPServerTransport({sessionIdGenerator:undefined,enableJsonResponse:true});
    await server.connect(transport);
    const response = await transport.handleRequest(request,{parsedBody:body});
    response.headers.set('Cache-Control','no-store');
    return response;
  } catch { return fail(500,'MCP request failed. Do not automatically retry a generation request.'); }
  finally { await server.close().catch(()=>{}); }
}
