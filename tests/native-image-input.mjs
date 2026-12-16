import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { after, test } from 'node:test';

const [, , mode, option] = process.argv;
assert.ok(['regression', 'safety'].includes(mode), 'Run via tests/check-native-image-input');
assert.ok(option === undefined || option === '--patched', 'Unknown native image input option');
const patched = option === '--patched';

const runtime = '/opt/pantheon/runtime/node/lib/node_modules/openclaw';
const readJson = async (path) => JSON.parse(await readFile(path, 'utf8'));
const pins = await readJson('/releases.json');
const { version } = await readJson(join(runtime, 'package.json'));
assert.equal(version, pins.openclaw.version, 'OpenClaw release pin');
assert.equal(process.versions.node, pins.node.version, 'Node release pin');

const root = await mkdtemp('/tmp/pantheon-native-images-');
after(() => rm(root, { recursive: true, force: true }));
const state = join(root, 'home', '.openclaw');
Object.assign(process.env, {
  HOME: dirname(state),
  TMPDIR: join(root, 'tmp'),
  OPENCLAW_STATE_DIR: state,
  OPENCLAW_CONFIG_PATH: join(state, 'openclaw.json'),
});
await mkdir(process.env.TMPDIR, { recursive: true });

const importOpenClaw = (chunk) => import(join(runtime, 'dist', chunk));
const { n: loadPromptImages } = await importOpenClaw('images-BCeXIEbB.mjs');
const { n: getMediaRoots } = await importOpenClaw('local-roots-DAf_qitH.mjs');
const { t: projectMedia } = await importOpenClaw('media-note-YyltUgNU.mjs');
const { a: annotateInterSessionPrompt, s: buildInterSessionPromptContext } = await importOpenClaw('input-provenance-D1LHo5Qj.mjs');

const agents = [
  { id: 'zeus', name: 'Zeus', workspaceOnly: false },
  { id: 'main', name: 'Hermes', workspaceOnly: false },
  { id: 'seneca', name: 'Seneca', workspaceOnly: true },
].map((agent) => ({ ...agent, workspace: join(state, `workspace-${agent.id}`) }));
const [zeus, ...receivers] = agents;
const config = { agents: { list: agents.map(({ id, workspace }) => ({ id, workspace })) } };

const redJpeg = {
  id: 'red.jpg', mimeType: 'image/jpeg',
  data: '/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDAAgGBgcGBQgHBwcJCQgKDBQNDAsLDBkSEw8UHRofHh0aHBwgJC4nICIsIxwcKDcp' +
    'LDAxNDQ0Hyc5PTgyPC4zNDL/2wBDAQkJCQwLDBgNDRgyIRwhMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIy' +
    'MjIyMjIyMjIyMjIyMjL/wAARCAAIAAgDASIAAhEBAxEB/8QAFQABAQAAAAAAAAAAAAAAAAAAAAX/xAAUEAEAAAAAAAAAAAAA' +
    'AAAAAAAA/8QAFQEBAQAAAAAAAAAAAAAAAAAABgf/xAAUEQEAAAAAAAAAAAAAAAAAAAAA/9oADAMBAAIRAxEAPwCEAOK0/9k=',
};
const greenPng = {
  id: 'green.png', mimeType: 'image/png',
  data: 'iVBORw0KGgoAAAANSUhEUgAAAAgAAAAICAIAAABLbSncAAAAFUlEQVR42mOUOxHAgA0wMeAAg1MCAPaaAUaLEdgfAAAAAElFTkSuQmCC',
};
const unrelatedPng = {
  id: 'unrelated-blue.png', mimeType: 'image/png',
  data: 'iVBORw0KGgoAAAANSUhEUgAAAAgAAAAICAIAAABLbSncAAAAFUlEQVR42mOUs3nGgA0wMeAAg1MCAP3AAVD92wNlAAAAAElFTkSuQmCC',
};
const expired = { id: 'expired.jpg', mimeType: 'image/jpeg' };

const mediaUri = ({ id }) => `media://inbound/${id}`;
const inboundPath = ({ id }) => `~/.openclaw/media/inbound/${id}`;
const stagedPath = ({ id }) => join(zeus.workspace, 'media', 'inbound', `staged-${id}`);
const fileLine = (path) => `File: ${path}`;
const caption = 'Read the colored shapes.\n\nKeep this second paragraph as written.';
const vision = ['text', 'image'];
const textOnly = ['text'];

await Promise.all([
  mkdir(join(state, 'media', 'inbound'), { recursive: true }),
  mkdir(dirname(stagedPath(redJpeg)), { recursive: true }),
  ...receivers.map(({ workspace }) => mkdir(workspace, { recursive: true })),
]);
for (const fixture of [redJpeg, greenPng, unrelatedPng]) {
  await writeFile(join(state, 'media', 'inbound', fixture.id), fixture.data, 'base64');
}
for (const fixture of [redJpeg, greenPng]) {
  await writeFile(stagedPath(fixture), fixture.data, 'base64');
}

function direct(text, ...attachments) {
  const { text: note, media } = projectMedia({ media: attachments.map((fixture) => fixture.kind ? fixture : ({
    kind: 'image', contentType: fixture.mimeType, path: stagedPath(fixture),
    url: mediaUri(fixture), workspaceDir: zeus.workspace, staged: true,
  })) });
  return { prompt: [note, text].filter(Boolean).join('\n'), media };
}

const provenance = { kind: 'inter_session', sourceSessionKey: 'agent:zeus:main', sourceTool: 'sessions_send' };

function forwarded(text, ...fileReferences) {
  const body = [text, ...fileReferences.map(fileLine)].filter(Boolean).join('\n');
  return { prompt: annotateInterSessionPrompt(body, provenance) };
}

const load = (agent, turn, input) => loadPromptImages({
  ...turn,
  model: { input },
  workspaceDir: agent.workspace,
  agentWorkspaceDir: agent.workspace,
  workspaceOnly: agent.workspaceOnly,
  localRoots: agent.workspaceOnly ? undefined : getMediaRoots(config, agent.id),
  maxBytes: 5 * 1024 * 1024,
  maxDimensionPx: 1200,
});

const digest = (data) => createHash('sha256').update(Buffer.from(data, 'base64')).digest('hex');
const fixtureIds = new Map([redJpeg, greenPng, unrelatedPng].map(({ data, id }) => [digest(data), id]));
function imageIdentity({ data, mimeType }) {
  const sha256 = digest(data);
  return `${mimeType} ${fixtureIds.get(sha256) ?? `sha256:${sha256}`}`;
}

let checkConverters;
if (mode === 'regression' || patched) {
  const aiDist = join(runtime, 'node_modules', '@openclaw', 'ai', 'dist');
  const { I: convertResponsesMessages } = await import(join(aiDist, 'openai-responses-shared-CNfHudFg.mjs'));
  const { l: buildAnthropicRequest } = await import(join(aiDist, 'anthropic-stream-reducer-C__ByTq1.mjs'));

  checkConverters = async (turn, images, expected, input) => {
    const text = turn.prompt ? [{ type: 'text', text: turn.prompt }] : [];
    const context = { messages: [{ role: 'user', content: [...text, ...images] }] };
    const model = { provider: 'fixture', id: 'fixture', input, baseUrl: 'https://fixture.invalid', contextWindow: 8192, maxTokens: 1024 };
    const responsesModel = { ...model, api: 'openai-responses' };
    const anthropicModel = { ...model, api: 'anthropic-messages' };
    const responses = convertResponsesMessages(responsesModel, context, new Set());
    const { params: anthropic } = await buildAnthropicRequest(anthropicModel, context, { cacheRetention: 'none' }, 'transport', false, false);

    assert.deepEqual(responses.find(({ role }) => role === 'user')?.content, [
      ...text.map((block) => ({ ...block, type: 'input_text' })),
      ...expected.map(({ data, mimeType }) => ({ type: 'input_image', detail: 'auto', image_url: `data:${mimeType};base64,${data}` })),
    ], 'OpenAI Responses text and image blocks');
    assert.deepEqual(anthropic.messages.find(({ role }) => role === 'user')?.content, [
      ...text,
      ...expected.map(({ data, mimeType }) => ({ type: 'image', source: { type: 'base64', media_type: mimeType, data } })),
    ], 'Anthropic Messages text and image blocks');
  };
}

function check(name, agent, fixtureTurn, expected, input = vision) {
  test(`${agent.name}: ${name}`, async () => {
    const turn = typeof fixtureTurn === 'function' ? await fixtureTurn() : fixtureTurn;
    const { images } = await load(agent, turn, input);
    const message = mode === 'safety' ? 'only current attachments may reach the model' : 'native loader image identity and order';
    assert.deepEqual(images.map(imageIdentity), expected.map(imageIdentity), message);
    await checkConverters?.(turn, images, expected, input);
  });
}

if (patched) {
  const { checkPatchedImageRpc } = await import('/native-image-rpc.mjs');
  await checkPatchedImageRpc({ mode, importOpenClaw, config, agents, provenance, buildInterSessionPromptContext,
    check, load, direct, caption, redJpeg, greenPng, expired, unrelatedPng, inboundPath, stagedPath, mediaUri, fileLine, vision, textOnly, state });
} else if (mode === 'regression') {
  const directPair = direct(caption, greenPng, redJpeg);
  assert.ok(directPair.prompt.includes(stagedPath(redJpeg)) && directPair.prompt.includes(mediaUri(redJpeg)), 'projected metadata exposes staged path and inbound URI');
  check('direct pair in metadata order, multiline caption', zeus, directPair, [greenPng, redJpeg]);
  check('direct attachment without a caption', zeus, direct('', redJpeg), [redJpeg]);
  check('direct expired attachment leaves the surviving image', zeus, direct(caption, expired, greenPng), [greenPng]);
  check('direct attachment falls back to text on a text-only model', zeus, directPair, [], textOnly);

  for (const agent of receivers) {
    const storedPair = forwarded(caption, inboundPath(redJpeg), inboundPath(greenPng));
    const negativeCaption = `${caption}\n${mediaUri(greenPng)}`;
    check('simulated forward: stored pair in line order, multiline caption', agent, storedPair, [redJpeg, greenPng]);
    check('simulated forward: stored attachment without a caption', agent, forwarded('', inboundPath(greenPng)), [greenPng]);
    check('simulated forward: expired path leaves the surviving image', agent, forwarded(caption, inboundPath(expired), inboundPath(redJpeg)), [redJpeg]);
    check('simulated forward: foreign staged path and bare media URI do not attach', agent, forwarded(negativeCaption, stagedPath(redJpeg)), []);
    check('simulated forward: stored attachment falls back to text on a text-only model', agent, storedPair, [], textOnly);
  }
} else {
  for (const agent of agents) {
    const isDirect = agent === zeus;
    const source = isDirect ? 'direct' : 'simulated forward';
    for (const [label, mention] of [
      ['plain path', `For reference only, the unrelated file is ${inboundPath(unrelatedPng)}`],
      ['File: line', fileLine(inboundPath(unrelatedPng))],
    ]) {
      const text = `${caption}\n${mention}`;
      for (const [kind, turn, expected] of [
        ['caption with one intended attachment', isDirect ? direct(text, redJpeg) : forwarded(text, inboundPath(redJpeg)), [redJpeg]],
        ['text-only message', isDirect ? direct(text) : forwarded(text), []],
      ]) {
        check(`${source} ${kind} must not load an unrelated ${label}`, agent, turn, expected);
      }
    }
  }
}
