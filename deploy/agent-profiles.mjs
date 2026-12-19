import { closeSync, constants, fstatSync, openSync, readFileSync } from 'node:fs';
import { dirname, isAbsolute, join } from 'node:path';

const household = ['zeus', 'main', 'seneca'];
const unavailable = () => { throw new Error('Профиль модели недоступен. Проверь «Модели» или «Подписки».'); };

function readPrivate(file) {
  if (!file || !isAbsolute(file)) return unavailable();
  let fd;
  try {
    fd = openSync(file, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
    const info = fstatSync(fd);
    if (!info.isFile() || info.uid !== process.getuid() || info.nlink !== 1 || info.mode & 0o077 || info.size > 65536) return unavailable();
    return JSON.parse(readFileSync(fd, 'utf8'));
  } catch { return unavailable(); }
  finally { if (fd !== undefined) closeSync(fd); }
}

export function resolveProfile(state, agentId, registry) {
  if (!household.includes(agentId)) return;
  if (state?.version !== 1 || !Number.isSafeInteger(state.revision) || state.revision < 1 || state.blocked || state.switching) return unavailable();
  for (const id of household) {
    const p = state.profiles?.[id];
    if (!p?.connectionId || !p.generation || !p.model || !/^pantheon-[a-z0-9.-]{1,90}$/.test(p.route) ||
        !['low', 'medium', 'high'].includes(p.effort)) return unavailable();
    if (registry) {
      const provider = registry[p.provider];
      const rows = provider?.models?.filter(m => m.id === p.route);
      if (provider?.api !== 'openai-responses' || rows?.length !== 1 || !rows[0].reasoning ||
          !rows[0].input?.includes('image') || !rows[0].input.includes('text')) return unavailable();
    }
  }
  return { ...state.profiles[agentId], agentId, revision: state.revision };
}

export function profileFor(agentId, cfg) {
  if (process.env.PANTHEON_PROFILE_FILE === undefined || !household.includes(agentId)) return;
  const file = process.env.PANTHEON_PROFILE_FILE;
  const state = readPrivate(file);
  const p = resolveProfile(state, agentId, cfg?.models?.providers);
  const rows = readPrivate(join(dirname(file), 'connections.json'));
  if (!Array.isArray(rows) || state.tracking?.[p.connectionId] === 'stopped') return unavailable();
  const matches = rows.filter(row => row.id === p.connectionId);
  const aliases = rows.flatMap(row => row.models.filter(model => model.route === p.route));
  const m = aliases[0];
  if (matches.length !== 1 || matches[0].generation !== p.generation || aliases.length !== 1 ||
      !matches[0].models.includes(m) || m.provider !== p.provider || m.model !== p.model ||
      m.tools !== true || m.images !== true || !Array.isArray(m.efforts) || !m.efforts.includes(p.effort)) return unavailable();
  return p;
}

// Validate the full candidate with the same registry checks as pinRun. Only
// this dry run may inspect a fenced revision as if it were already published.
export function acceptsProfiles(state, cfg) {
  if (!cfg.models?.providers) return false;
  try {
    resolveProfile({...state, switching:false}, 'zeus', cfg.models.providers);
    return true;
  } catch { return false; }
}

// Channel admission also resolves agent config. Leave it usable for owner
// recovery; pinRun and verifyAttempt still require a valid live snapshot.
export function admissionProfile(agentId, cfg) {
  try { return profileFor(agentId, cfg); }
  catch { return {provider:'pantheon',route:'unavailable',effort:'high'}; }
}

export function pinRun(params, cfg) {
  const agentId = params.sessionKey?.match(/^agent:([^:]+):/)?.[1] ?? params.agentId;
  const profile = profileFor(agentId, cfg);
  if (!profile) return params;
  if (params.agentId && params.agentId !== agentId) return unavailable();
  return { ...params, provider: profile.provider, model: profile.route, fallbacksOverride: [],
    requestedRouteResolution: undefined, thinkLevel: profile.effort, thinkLevelOverride: profile.effort,
    thinkingExplicit: true, pantheonProfile: profile };
}

export function verifyAttempt(profile, model, body) {
  const active = profileFor(profile.agentId);
  if (!active || Object.keys(active).some(k => active[k] !== profile[k]) || model.provider !== profile.provider ||
      model.id !== profile.route || model.api !== 'openai-responses' || !model.reasoning || !model.input?.includes('image') ||
      body.model !== profile.route || body.reasoning?.effort !== profile.effort) return unavailable();
}

export function profileOptions(attempt, agentId, model, options) {
  const profile = attempt.pantheonProfile ?? profileFor(agentId, attempt.config);
  const handoff = attempt.pantheonPhotoHandoff;
  if (!profile && !handoff) return options;
  if (profile && (profile.agentId !== agentId || model.id !== profile.route || model.provider !== profile.provider)) return unavailable();
  return { ...options, ...(profile && { reasoning: profile.effort }), onPayload: async (payload, resolved) => {
    const body = await options.onPayload?.(payload, resolved) ?? payload;
    if (profile) verifyAttempt(profile, model, body);
    if (Array.isArray(body.input)) {
      // OpenClaw may append another user-role runtime context. Match the
      // complete ordered set from this attempt, never role or prompt text alone.
      const expected = handoff?.photoUnavailable ? [] : (attempt.pantheonImages ?? []).map(
        image=>`data:${image.mimeType};base64,${image.data}`);
      const current = expected.length ? body.input.findLastIndex(item=>{
        if (item.role !== 'user' || !Array.isArray(item.content)) return false;
        const images = item.content.filter(part=>part.type === 'input_image');
        return images.length === expected.length && images.every((part,i)=>part.image_url === expected[i]);
      }) : -1;
      if (expected.length && current === -1) return unavailable();
      const withoutImages = parts => parts.filter(part=>part.type !== 'input_image');
      body.input = body.input.map((item,index)=> {
        if (item.type === 'function_call_output' && Array.isArray(item.output))
          return {...item, output:withoutImages(item.output)};
        if (!Array.isArray(item.content) || (index === current && !handoff?.photoUnavailable)) return item;
        return {...item, content:withoutImages(item.content)};
      });
    }
    if (handoff?.readOnly) {
      body.tools = [];
      delete body.tool_choice;
    }
    return body;
  } };
}
