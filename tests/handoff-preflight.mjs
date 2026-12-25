import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { mkdtemp, rm } from 'node:fs/promises';
import { createServer } from 'node:http';
import { registerHooks } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';

const home = await mkdtemp(join(tmpdir(), 'handoff-home-'));
after(() => rm(home, { recursive: true, force: true }));
const state = join(home, '.openclaw');
Object.assign(process.env, {
  HOME: home,
  OPENCLAW_HOME: home,
  OPENCLAW_STATE_DIR: state,
  OPENCLAW_CONFIG_PATH: join(state, 'openclaw.json'),
});

const dist = join(process.env.PANTHEON_FIXTURE_PACKAGE, 'dist');
const importPinned = (chunk) => import(join(dist, chunk));
registerHooks({
  load(url, context, next) {
    const result = next(url, context);
    if (url.endsWith('/agent-command-BxfPyneb.mjs')) {
      return { ...result, source: `${result.source}\nexport { runCommandPreflightMaintenance };` };
    }
    return result;
  },
});

const { runCommandPreflightMaintenance: preflight } = await importPinned('agent-command-BxfPyneb.mjs');
const { f: withCaller, o: getCaller, t: captureCaller } = await importPinned('gateway-caller-context-4PMKhr4G.mjs');
const { c: runInstance, o: operatorAuthority } = await importPinned('admitted-run-context-CSEnDWW9.mjs');
const { f: lifecycleGeneration } = await importPinned('agent-run-registry-Dvv4_0by.mjs');
const { O: setRuntimeConfig } = await importPinned('runtime-snapshot-vj1MIh8M.mjs');
const { w: upsertSession } = await importPinned('session-store-runtime-DrlYbn_f.mjs');
const { r: appendMessage } = await importPinned('session-transcript-runtime-C-wtXHOI.mjs');

const senderKey = 'agent:zeus:main';
const provenance = { kind: 'inter_session', sourceTool: 'sessions_send', sourceChannel: 'telegram', sourceSessionKey: senderKey };
const expiredCaller = /agent tool caller authority is no longer active/;
const revokedSource = 'recipient source revoked';
const cancelledRecipient = new Error('recipient run cancelled');
const usage = { input: 1, output: 1, totalTokens: 2, cacheRead: 0, cacheWrite: 0,
  cost: { input: 0, output: 0, total: 0, cacheRead: 0, cacheWrite: 0 } };

async function startSummaryEndpoint(t) {
  const requests = [];
  const server = createServer(async (req, res) => {
    let body = '';
    for await (const chunk of req) body += chunk;
    requests.push({ path: req.url, body });
    if (req.url !== '/v1/responses') {
      res.writeHead(404).end();
      return;
    }
    const text = 'Synthetic summary of previous requests.';
    const part = { type: 'output_text', text, annotations: [] };
    const item = { type: 'message', id: 'msg_fixture', role: 'assistant', status: 'completed', content: [part] };
    res.writeHead(200, { 'content-type': 'text/event-stream' });
    for (const event of [
      { type: 'response.output_item.added', output_index: 0, item: { ...item, content: [] } },
      { type: 'response.content_part.added', output_index: 0, part: { ...part, text: '' } },
      { type: 'response.output_text.delta', output_index: 0, delta: text },
      { type: 'response.output_item.done', output_index: 0, item },
      { type: 'response.completed', response: { id: 'resp_fixture', status: 'completed', output: [item],
        usage: { input_tokens: 1, output_tokens: 1, total_tokens: 2 } } },
    ]) res.write(`event: ${event.type}\ndata: ${JSON.stringify(event)}\n\n`);
    res.end();
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => new Promise((resolve) => server.close(resolve)));
  return { requests, baseUrl: `http://127.0.0.1:${server.address().port}/v1` };
}

async function runPreflight(t, { agentId = 'main', callerAgent = 'zeus', callerChannel = 'telegram', inputProvenance = provenance,
  revokeOnRetain = false, cancelOnRetain = false } = {}) {
  const dir = await mkdtemp(join(tmpdir(), 'handoff-preflight-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const { requests, baseUrl } = await startSummaryEndpoint(t);
  const provider = 'fixture';
  const model = 'fixture-model';
  const api = 'openai-responses';
  const cfg = {
    agents: {
      defaults: { workspace: dir, skipBootstrap: true, model: { primary: `${provider}/${model}` },
        compaction: { keepRecentTokens: 500, mode: 'default', postIndexSync: 'off', memoryFlush: { enabled: false } } },
      entries: { zeus: {}, main: {}, seneca: {} },
    },
    models: { providers: { [provider]: {
      baseUrl, apiKey: 'fixture', api,
      models: [{ id: model, name: model, input: ['text'], contextWindow: 32000, maxTokens: 4096 }],
    } } },
    plugins: { allow: ['memory-core'] },
    session: { store: join(dir, '{agentId}', 'sessions.json') },
  };
  setRuntimeConfig(cfg);
  const sessionKey = `agent:${agentId}:main`;
  const sessionId = randomUUID();
  const sessionEntry = { sessionId, updatedAt: Date.now(), totalTokens: 31000, totalTokensFresh: true, totalTokensVersion: 1 };
  const storePath = join(dir, agentId, 'sessions.json');
  await upsertSession({ agentId, sessionKey, storePath, entry: sessionEntry });
  for (let i = 0; i < 4; i++) {
    for (const message of [
      { role: 'user', content: `History turn ${i}. `.repeat(300), timestamp: Date.now() },
      { role: 'assistant', content: [{ type: 'text', text: `Answer ${i}` }], provider, model, api,
        usage, stopReason: 'stop', timestamp: Date.now() },
    ]) {
      const append = await appendMessage({ agentId, sessionKey, sessionId, storePath, config: cfg, message });
      assert.equal(append.kind, 'result');
    }
  }
  const callerKey = `agent:${callerAgent}:main`;
  const recipientAbort = new AbortController();
  let recipientActive = true;
  let senderActive = true;
  return withCaller({
    agentId: callerAgent,
    sessionKey: callerKey,
    turnSourceChannel: callerChannel,
    operationalRunInstance: runInstance(randomUUID()),
    receiptAuthority: () => senderActive,
  }, async () => {
    captureCaller()();
    senderActive = false;
    assert.throws(() => captureCaller()(), expiredCaller);
    try {
      const entry = await preflight({
        prepared: { cfg, sessionAgentId: agentId, sessionKey, sessionId, workspaceDir: dir, timeoutMs: 30000,
          sessionStore: { [sessionKey]: sessionEntry }, storePath, body: 'Accepted hand-off' },
        opts: {
          inputProvenance, operationalRunInstance: runInstance(randomUUID()), abortSignal: recipientAbort.signal,
          assertSourceCurrent() { if (!recipientActive) throw new Error(revokedSource); },
          operatorAuthority: operatorAuthority({
            scopes: ['operator.write'], assertCurrent() {},
            retain() {
              if (revokeOnRetain) recipientActive = false;
              if (cancelOnRetain) recipientAbort.abort(cancelledRecipient);
            },
          }),
        },
        sessionEntry,
        modelSelection: { provider, model, defaultModel: model, sessionEntryForAttempt: sessionEntry },
        embeddedSessionState: { runContext: { messageChannel: 'internal' } },
        lifecycleGeneration: lifecycleGeneration(),
        onCommittedSessionId: assert.fail,
      });
      assert.deepEqual(requests.map(({ path }) => path), ['/v1/responses']);
      assert.match(requests[0].body, /History turn 0/);
      assert.equal(entry.sessionId, sessionId);
      assert.equal(entry.compactionCount, 1);
      return entry;
    } catch (error) {
      if (expiredCaller.test(error.message) || error.message === revokedSource || error === cancelledRecipient) {
        assert.deepEqual(requests, []);
      }
      throw error;
    } finally {
      assert.equal(getCaller()?.sessionKey, callerKey);
      assert.throws(() => captureCaller()(), expiredCaller);
    }
  });
}

for (const agentId of ['main', 'seneca']) {
  test(`expired Zeus receipt does not block ${agentId} preflight`, async (t) => {
    assert.ok((await runPreflight(t, { agentId })).sessionId);
  });
}

test('revoked explicit recipient source still blocks preflight', async (t) => {
  await assert.rejects(runPreflight(t, { revokeOnRetain: true }), new RegExp(revokedSource));
});

test('recipient cancellation during compaction authority retention blocks preflight', async (t) => {
  await assert.rejects(runPreflight(t, { cancelOnRetain: true }), (error) => error === cancelledRecipient);
});

test('unrelated caller still fails the native receipt check', async (t) => {
  await assert.rejects(runPreflight(t, { callerAgent: 'seneca' }), expiredCaller);
});

test('Telegram provenance does not override an unrelated ambient channel', async (t) => {
  await assert.rejects(runPreflight(t, { callerChannel: 'webchat' }), expiredCaller);
});

test('unrelated structured provenance does not displace Zeus', async (t) => {
  await assert.rejects(runPreflight(t, { inputProvenance: { ...provenance, sourceSessionKey: 'agent:seneca:main' } }), expiredCaller);
});

test('Zeus compaction does not displace its own caller', async (t) => {
  await assert.rejects(runPreflight(t, { agentId: 'zeus' }), expiredCaller);
});
