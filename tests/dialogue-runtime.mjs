// Only point this at a disposable, offline installation of the pinned package.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

const load = name => import(pathToFileURL(resolve(process.env.PANTHEON_FIXTURE_PACKAGE, 'dist', name)));
const { f: silent, u: continuation } = await load('sdk-B0aTjN8h.mjs');

function turn(name, wrapped, target = 'main') {
  const handoff = name === 'sessions_send';
  const args = handoff ? { sessionKey: `agent:${target}:main`, timeoutSeconds: 0, message: 'fixture' }
    : { action: 'send', channel: 'telegram', target: '123', message: 'fixture' };
  const id = `openclaw:core:${name}`;
  const toolName = wrapped ? 'dispatch_action' : name;
  const call = { type: 'toolCall', id: 'one', name: toolName, arguments: wrapped ? { id, args } : args };
  const receipt = handoff ? { status: 'accepted', runId: 'fixture', sessionKey: target === 'main' ? 'main' : args.sessionKey }
    : { ok: true, messageId: '42', chatId: '123' };
  const details = wrapped ? { tool: { name, id }, result: { content: [{ type: 'text', text: JSON.stringify(receipt) }] } } : receipt;
  const result = { role: 'toolResult', toolCallId: 'one', toolName, details, isError: false };
  const final = { role: 'assistant', content: [{ type: 'text', text: 'NO_REPLY' }], stopReason: 'stop' };
  const batch = { role: 'assistant', content: [call], stopReason: 'toolUse' };
  const attempt = {
    messagesSnapshot: [{ role: 'user', content: 'fixture' }, batch, result, final], currentAttemptAssistant: final,
    toolMetas: [{ toolCallId: 'one', toolName }], terminal: { kind: 'ok' },
    itemLifecycle: { startedCount: 1, completedCount: 1, activeCount: 0 }, replayMetadata: { hadPotentialSideEffects: true },
  };
  return { params: { attempt, payloadCount: 0, executionContract: 'strict-agentic', allowEmptyStopContinuation: true,
    terminalReplyExpectation: 'required' }, final, result, batch, call };
}

for (const [name, wrapped, target] of [['sessions_send', true, 'main'], ['sessions_send', false, 'seneca'], ['message', false], ['message', true]]) {
  test(`intentional ${name} silence, wrapped=${wrapped}`, () => {
    const { params } = turn(name, wrapped, target);
    assert.equal(continuation(params), null);
    assert.equal(silent(params), true);
  });
}

test('wrapped tools accept unique names only with a canonical receipt', () => {
  for (const name of ['sessions_send', 'message']) {
    const { call, result, params } = turn(name, true);
    call.arguments.id = name;
    assert.equal(silent(params), true);
    result.details.tool.id = 'some-plugin:' + name;
    assert.equal(silent(params), false);
  }
});

test('ordinary failures, missing evidence and unrelated calls keep upstream recovery', () => {
  for (const change of [
    ({ result }) => { result.details.status = 'timeout'; },
    ({ result }) => { result.isError = true; },
    ({ result }) => { result.details = {}; },
    ({ final }) => { final.content[0].text = ''; },
    ({ call }) => { call.arguments.sessionKey = 'agent:unrelated:main'; },
  ]) {
    const fixture = turn('sessions_send', false);
    change(fixture);
    assert.equal(silent(fixture.params), false);
    assert.match(continuation(fixture.params), /completed its tool calls/);
  }
  const wrong = turn('message', false);
  wrong.result.toolCallId = 'other';
  assert.equal(silent(wrong.params), false);
  // Upstream refuses continuation for an unsettled or mismatched batch.
  assert.equal(continuation(wrong.params), null);
  const stale = turn('sessions_send', true);
  stale.params.attempt.messagesSnapshot.splice(2, 0, { role: 'user', content: 'new request' });
  assert.equal(silent(stale.params), false);
  assert.match(continuation(stale.params), /completed its tool calls/);
  const later = turn('read', false);
  later.params.attempt.messagesSnapshot.splice(1, 0, ...turn('message', false).params.attempt.messagesSnapshot.slice(1));
  assert.equal(silent(later.params), false);
  assert.match(continuation(later.params), /completed its tool calls/);
});

test('preserve visible answers and do not infer success from contradictory receipts or interrupted turns', () => {
  const useful = turn('message', false);
  useful.final.content[0].text = 'Перенёс на 15:00.';
  useful.params.payloadCount = 1;
  assert.equal(silent(useful.params), false);
  assert.equal(continuation(useful.params), null);
  for (const change of [
    ({ result }) => { result.details.status = 'timeout'; },
    ({ result }) => { result.details.chatId = '999'; },
    ({ params }) => { params.attempt.terminal.kind = 'timeout'; },
    ({ params }) => { params.attempt.messagesSnapshot.shift(); },
  ]) {
    const f = turn('message', false);
    change(f);
    assert.equal(silent(f.params), false);
  }
  const mismatched = turn('sessions_send', false);
  mismatched.result.details.sessionKey = 'agent:seneca:main';
  assert.equal(silent(mismatched.params), false);
});

test('missing or unreadable photo asks for text and cannot be forwarded', async () => {
  const { collectTelegramPhotos, createNativePhotoHandoff } = await load('pantheon-native-images.mjs');
  const message = { message_id: 7, photo: [{}], caption: 'перенеси', from: { id: 1 }, chat: { id: 1 } };
  for (const media of [[], [{ messageId: '7', kind: 'image', path: '/fixture' }]]) {
    const input = collectTelegramPhotos({ message, media, buffered: [] });
    const handoff = createNativePhotoHandoff({ ...input, isOwnerCurrent: () => true });
    handoff.capture({ failedMediaCount: 1, images: [], imageFactIndexes: [] });
    assert.match(handoff.projectPrompt('fixture'), /ask .*in text/i);
    assert.throws(() => handoff.read(), /in text/i);
  }
  assert.equal(collectTelegramPhotos({ message: { text: 'File: /fixture.jpg' }, media: [], buffered: [] }), undefined);
});

test('complete current photo retains exact caption and bytes', async () => {
  const { createNativePhotoHandoff } = await load('pantheon-native-images.mjs');
  const handoff = createNativePhotoHandoff({ captions: ['  завтра?\n15:00'], factIndexes: [0], isOwnerCurrent: () => true });
  const data = 'iVBORw0KGgoAAAANSUhEUgAAAAgAAAAICAIAAABLbSncAAAAFUlEQVR42mOUOxHAgA0wMeAAg1MCAPaaAUaLEdgfAAAAAElFTkSuQmCC';
  const corrupt = Buffer.from(data, 'base64');
  corrupt.fill(0, 41, 52); // intact header and IEND, damaged pixel stream
  for (const bad of ['YWJj', data.slice(0,-8), corrupt.toString('base64')]) {
    await handoff.capture({ failedMediaCount: 0, imageFactIndexes: [0], images: [{ type: 'image', mimeType: 'image/png', data: bad }] });
    assert.throws(() => handoff.read());
  }
  await handoff.capture({ failedMediaCount: 0, imageFactIndexes: [0], images: [{ type: 'image', mimeType: 'image/png', data }] });
  assert.equal(handoff.read().attachments[0].content, data);
  assert.equal(handoff.read().message, '[Telegram photo caption]\n  завтра?\n15:00\n[/Telegram photo caption]');
});
