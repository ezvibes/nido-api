import test from 'node:test';
import assert from 'node:assert/strict';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { createFirenzeMcpServer, createNidoClient, DEV_API } from './firenze.mjs';

const ID = 'd4354770-07b6-4ed3-9a52-cf17b40f841a';
const valid = { windowKey: '2026-12-29', featuredShow: 'Big Something at Lincoln Theatre, Dec 30 and 31' };
async function session(handler, run) {
  const calls = [];
  const api = createNidoClient({ token: 'fixture-token', fetchImpl: async (url, opts) => {
    calls.push({ url: String(url), ...opts, body: opts.body ? JSON.parse(opts.body) : undefined });
    return handler(url, opts);
  }});
  const server = createFirenzeMcpServer(api);
  const client = new Client({ name: 'fixture-client', version: '1' });
  const [c, s] = InMemoryTransport.createLinkedPair();
  await server.connect(s);
  await client.connect(c);
  try { await run(client, calls); } finally { await client.close(); await server.close(); }
}
const ok = (data) => new Response(JSON.stringify(data), { status: 200 });
const call = (c, name, args) => c.callTool({name, arguments:args});
const data = (r) => JSON.parse(r.content[0].text).data;

test('MCP client discovers six scoped tools and no stage/publish/replay tools', async () => {
  await session(() => ok({}), async (c, calls) => {
    const { tools } = await c.listTools();
    assert.equal(tools.length, 6);
    assert.equal(tools.filter(x => x.annotations.readOnlyHint === false).length, 1);
    assert.equal(tools.find(x => x.name === 'firenze_generate_draft').annotations.idempotentHint, false);
    assert.equal(calls.length, 0);
  });
});

test('NYE preview and generation use the existing API, canonical week and forced no-staging flags', async () => {
  await session((u) => ok(u.pathname.endsWith('preview-sources') ? { concertsCount: 12 } : { sessionId: ID, newsletterDraft: '# NYE draft', concertsCount: 12 }), async (c, calls) => {
    const p = await call(c, 'firenze_preview_sources', valid);
    assert.equal(data(p).concertsCount, 12);
    const g = await call(c, 'firenze_generate_draft', {...valid, confirmGenerate: true});
    assert.equal(data(g).sessionId, ID);
    assert.equal(calls.length, 2);
    for (const x of calls) {
      assert.ok(x.url.startsWith(DEV_API));
      assert.equal(x.body.windowKey, '2026-12-29');
      assert.equal(x.body.autoPushToBeehiiv, false);
      assert.equal(x.body.useDatabase, true);
      assert.equal(x.body.includeJambaseCalendar, false);
      assert.equal(x.body.includeGoogleCalendar, false);
      assert.equal(x.redirect, 'error');
      assert.equal(x.headers.Authorization, 'Bearer fixture-token');
      assert.equal('confirmGenerate' in x.body, false);
      assert.equal('weekendRecap' in x.body, false);
    }
    assert.ok(calls[0].url.endsWith('/preview-sources'));
    assert.ok(calls[1].url.endsWith('/generate-weekly'));
  });
});

test('unconfirmed dispatch, non-Tuesday date, invalid date and source/staging override cannot reach Nido', async () => {
  await session(() => { throw Error('unexpected call'); }, async (c, calls) => {
    for (const [name, args] of [
      ['firenze_generate_draft', valid],
      ['firenze_generate_draft', {...valid, confirmGenerate:false}],
      ['firenze_preview_sources', {windowKey:'2026-12-30'}],
      ['firenze_preview_sources', {windowKey:'2026-02-31'}],
      ['firenze_generate_draft', {...valid, confirmGenerate:true, autoPushToBeehiiv:true}],
      ['firenze_preview_sources', {...valid, rawCalendarData:'unapproved'}],
    ]) assert.equal((await call(c,name,args)).isError,true, name);
    assert.equal(calls.length, 0);
  });
});

test('review is Firenze-scoped; other agent runs fail closed', async () => {
  await session((u) => ok(u.pathname.endsWith(ID) ? {agentKey:'venezia'} : {items:[]}), async (c,calls) => {
    assert.equal((await call(c,'firenze_list_runs',{limit:3})).isError,undefined);
    assert.match(calls[0].url,/agentKey=firenze&limit=3$/);
    const r=await call(c,'firenze_get_run',{runId:ID});
    assert.equal(r.isError,true);
    assert.doesNotMatch(r.content[0].text,/venezia/);
  });
});

test('auth failure and transport failure are redacted and generation is not retried', async () => {
  await session(() => new Response('fixture-token private error', {status:401}), async(c,calls)=>{
    const r=await call(c,'firenze_generate_draft',{...valid,confirmGenerate:true});
    assert.equal(r.isError,true); assert.match(r.content[0].text,/401/); assert.doesNotMatch(r.content[0].text,/fixture-token/); assert.equal(calls.length,1);
  });
  await session(()=>{throw Error('fixture-token');},async(c,calls)=>{
    const r=await call(c,'firenze_generate_draft',{...valid,confirmGenerate:true});
    assert.equal(r.isError,true); assert.doesNotMatch(r.content[0].text,/fixture-token/); assert.equal(calls.length,1);
  });
});
