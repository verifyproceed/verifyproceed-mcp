import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { createServer } from '../src/server.js';
import { VerifyProceedClient } from '../src/client.js';

const PAIR = '0x' + 'ab'.repeat(20);

function fakeFetch(handler) {
  const calls = [];
  const fn = async (url, init) => {
    calls.push({ url, init, body: init.body ? JSON.parse(init.body) : undefined });
    return handler(url, init);
  };
  fn.calls = calls;
  return fn;
}

const json = (status, body) => ({ status, ok: status >= 200 && status < 300, json: async () => body });
const verdict = (v, extra = {}) => json(200, { verdict: v, confidence: 0.9, risk: 'low', expires_in: 300, decision: {}, evidence: [], failure_modes: [], ...extra });

async function connect({ apiKey = 'vp_test', fetchImpl }) {
  const server = createServer(new VerifyProceedClient({ apiKey, fetchImpl, timeoutMs: 200 }));
  const [a, b] = InMemoryTransport.createLinkedPair();
  const client = new Client({ name: 'test', version: '0' });
  await Promise.all([server.connect(a), client.connect(b)]);
  return client;
}

test('lists four tools, all read-only', async () => {
  const client = await connect({ fetchImpl: fakeFetch(() => verdict('proceed')) });
  const { tools } = await client.listTools();
  assert.deepEqual(tools.map((t) => t.name).sort(), ['check_conditions', 'get_coverage', 'guard_action', 'verify_decision']);
  for (const t of tools) assert.equal(t.annotations.readOnlyHint, true);
});

test('guard_action posts to /v1/acp/guard with the key and returns proceed', async () => {
  const f = fakeFetch(() => verdict('proceed'));
  const client = await connect({ fetchImpl: f });
  const r = await client.callTool({ name: 'guard_action', arguments: { action: 'swap', amount_usd: 50, pair_address: PAIR } });
  assert.equal(f.calls[0].url, 'https://api.verifyproceed.com/v1/acp/guard');
  assert.equal(f.calls[0].init.headers.authorization, 'Bearer vp_test');
  assert.deepEqual(f.calls[0].body, { chain: 'base', strict_mode: true, action: 'swap', amount_usd: 50, pair_address: PAIR });
  assert.equal(r.structuredContent.verdict, 'proceed');
  assert.match(r.content[0].text, /^PROCEED/);
});

test('guard_action forwards bridge and transfer fields', async () => {
  const f = fakeFetch(() => verdict('proceed'));
  const client = await connect({ fetchImpl: f });
  const tx = '0x' + '1'.repeat(64);
  await client.callTool({ name: 'guard_action', arguments: { action: 'bridge', bridge_status_url: 'https://status.example.com', tx_hash: tx } });
  assert.equal(f.calls[0].body.bridge_status_url, 'https://status.example.com');
  assert.equal(f.calls[0].body.tx_hash, tx);
});

test('block and wait verdicts say do not execute', async () => {
  for (const v of ['block', 'wait']) {
    const client = await connect({ fetchImpl: fakeFetch(() => verdict(v, { failure_modes: ['stablecoin_depeg'] })) });
    const r = await client.callTool({ name: 'guard_action', arguments: { action: 'bridge' } });
    assert.equal(r.structuredContent.verdict, v);
    assert.match(r.content[0].text, /do not execute/);
  }
});

test('bad address is rejected before any API call', async () => {
  const f = fakeFetch(() => verdict('proceed'));
  const client = await connect({ fetchImpl: f });
  const r = await client.callTool({ name: 'guard_action', arguments: { action: 'swap', pair_address: '0x123' } });
  assert.equal(r.isError, true);
  assert.equal(f.calls.length, 0);
});

test('missing key fails closed with a signup pointer, no API call', async () => {
  const f = fakeFetch(() => verdict('proceed'));
  const client = await connect({ apiKey: '', fetchImpl: f });
  const r = await client.callTool({ name: 'guard_action', arguments: { action: 'swap' } });
  assert.equal(r.structuredContent.verdict, 'block');
  assert.equal(r.structuredContent.verified, false);
  assert.match(r.content[0].text, /get-api-key/);
  assert.equal(f.calls.length, 0);
});

test('errors fail closed: 402, 429, 500, bad JSON, no verdict, network, timeout', async () => {
  const cases = [
    [() => json(402, {}), 'api_key_invalid_or_missing'],
    [() => json(429, {}), 'free_calls_used_up'],
    [() => json(500, {}), 'verifyproceed_http_error'],
    [() => ({ status: 200, ok: true, json: async () => { throw new Error('x'); } }), 'verifyproceed_bad_response'],
    [() => json(200, { verdict: 'maybe' }), 'verifyproceed_bad_response'],
    [() => { throw new TypeError('fetch failed'); }, 'verifyproceed_unreachable'],
    [(url, init) => new Promise((_, rej) => init.signal.addEventListener('abort', () => rej(Object.assign(new Error('aborted'), { name: 'AbortError' })))), 'verifyproceed_timeout'],
  ];
  for (const [handler, reason] of cases) {
    const client = await connect({ fetchImpl: fakeFetch(handler) });
    const r = await client.callTool({ name: 'guard_action', arguments: { action: 'swap' } });
    assert.equal(r.structuredContent.verdict, 'block', reason);
    assert.deepEqual(r.structuredContent.failure_modes, [reason]);
  }
});

test('check_conditions posts to /v1/oracle with defaults', async () => {
  const f = fakeFetch(() => verdict('proceed', { checks: {}, reasoning: '', data_age_seconds: 1, latency_ms: 1 }));
  const client = await connect({ fetchImpl: f });
  await client.callTool({ name: 'check_conditions', arguments: { chain: 'arbitrum' } });
  assert.equal(f.calls[0].url, 'https://api.verifyproceed.com/v1/oracle');
  assert.deepEqual(f.calls[0].body, { chain: 'arbitrum', assets: ['USDC'], action: 'generic' });
});

test('verify_decision passes checks through to /v1/decide', async () => {
  const f = fakeFetch(() => verdict('proceed'));
  const client = await connect({ fetchImpl: f });
  const checks = [{ type: 'stablecoin_depeg', asset_id: 'usd-coin' }];
  await client.callTool({ name: 'verify_decision', arguments: { goal: 'rebalance', checks } });
  assert.equal(f.calls[0].url, 'https://api.verifyproceed.com/v1/decide');
  assert.deepEqual(f.calls[0].body, { goal: 'rebalance', checks });
});

test('get_coverage works without a key and uses GET', async () => {
  const f = fakeFetch(() => json(200, { guard: { swap: {} } }));
  const client = await connect({ apiKey: '', fetchImpl: f });
  const r = await client.callTool({ name: 'get_coverage', arguments: {} });
  assert.equal(f.calls[0].init.method, 'GET');
  assert.equal(f.calls[0].init.headers.authorization, undefined);
  assert.equal(r.isError, false);
  assert.match(r.content[0].text, /swap/);
});
