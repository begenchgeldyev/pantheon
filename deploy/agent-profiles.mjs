import { closeSync, constants, fstatSync, openSync, readFileSync } from 'node:fs';
import { isAbsolute } from 'node:path';

const household = ['zeus', 'main', 'seneca'];
const unavailable = () => { throw new Error('Профиль модели недоступен. Проверь «Модели» или «Подписки».'); };

function snapshot() {
  const file = process.env.PANTHEON_PROFILE_FILE;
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
  if (state?.version !== 1 || !Number.isSafeInteger(state.revision) || state.revision < 1 || state.blocked) return unavailable();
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
  return resolveProfile(snapshot(), agentId, cfg?.models?.providers);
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
  const active = resolveProfile(snapshot(), profile.agentId);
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
      const current = body.input.findLastIndex(item=>item.role === 'user');
      body.input = body.input.map((item,index)=> {
        if (!Array.isArray(item.content) || (index === current && !handoff?.photoUnavailable)) return item;
        return {...item, content:item.content.filter(part=>part.type !== 'input_image')};
      });
    }
    if (handoff?.readOnly) {
      body.tools = [];
      delete body.tool_choice;
    }
    return body;
  } };
}
