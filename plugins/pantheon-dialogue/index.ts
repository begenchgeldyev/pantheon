import { execFile } from 'node:child_process';
import { closeSync, constants, fstatSync, openSync, readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { promisify } from 'node:util';
import type { OpenClawPluginApi, OpenClawPluginDefinition } from 'openclaw/plugin-sdk/plugin-entry';
import { Notes, type Fork } from './notes';
import { installedControls, originalCommand, type Origin } from './controls';

const origin = Symbol.for('pantheon.telegram.origin');
const callback = Symbol.for('pantheon.telegram.callback');

const route = 'agent:zeus:main';
const unavailable = 'Лимиты сейчас недоступны.';
const commands = new Set(['лимиты', 'лимиьы', 'лимиы', 'kbvbns', '/limits']);
type Context = { senderId?: string; sessionKey?: string; messageId?: string; accountId?: string;
  conversationId?: string; channelId?: string };
type Message = Context & { content: string; channel?: string; isGroup?: boolean; body?: string; [origin]?:Origin };
type PortfolioEntry = { enabled?: boolean; config?: Record<string, unknown> };

// The portfolio webhook replaces private questions before any dispatch hook runs.
function filtersNotes(account: string, entry?: PortfolioEntry) {
  const config = entry?.config;
  return entry?.enabled !== false && config?.verifiedIsolation === true &&
    (config.account === account || (Array.isArray(config.additionalAccounts) && config.additionalAccounts.includes(account)));
}

function ownerChat() {
  const fd = openSync(homedir() + '/bin/remind-impl/owner-chat', constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  try {
    const info = fstatSync(fd);
    if (!info.isFile() || info.uid !== process.getuid?.() || info.mode & 0o077 || info.size > 64) return '';
    return readFileSync(fd, 'utf8').trim();
  } finally {
    closeSync(fd);
  }
}

async function limits() {
  const { stdout } = await promisify(execFile)(homedir() + '/bin/ai-limits', [], {
    timeout: 15000, killSignal: 'SIGKILL', maxBuffer: 16384, encoding: 'utf8',
  });
  return stdout;
}

// Reconstruct only report lines. The helper also prints provider diagnostics.
function formatLimits(raw: string) {
  const lines = raw.trim().split(/\r?\n/);
  const time = lines.shift()?.match(/^\*\*Осталось лимитов · ((?:[01]\d|2[0-3]):[0-5]\d)\*\*$/)?.[1];
  if (!time) return unavailable;
  const output = [`Лимиты · ${time}`];
  let quota = false;
  let resets = false;
  for (const line of lines) {
    if (!line || /^[—─-]+$/.test(line)) continue;
    if (/^\*\*[\p{L}\d ._()+/-]{1,72}\*\*$/u.test(line)) {
      resets = line === '**Сбросы**';
      output.push(line);
    } else if (resets && /^[\p{L}\d ._()+/-]{1,72} — \d+$/u.test(line)) output.push(line);
    else if (line.startsWith('Недоступно · ')) output.push('Недоступно');
    else if (/^[\p{L}\d ._·()+/-]{1,72} — осталось (?:100|\d{1,2})%(?: · сброс (?:в \d\d:\d\d|[а-я]{2} \d{1,2} [а-я]{3,10}))?$/u.test(line)) {
      output.push(line);
      quota = true;
    } else return unavailable;
  }
  const text = output.join('\n');
  return quota && text.length <= 3800 ? text : unavailable;
}

export class Dialogue {
  private readonly recent = new Set<string>();
  private readonly notes?: Notes;
  private currentOwner = '';

  constructor(private account: string, private owner: () => string, private read: () => Promise<string>,
              fork?: Fork, now = Date.now, portfolio?: PortfolioEntry) {
    if (fork) this.notes = new Notes(fork, now, filtersNotes(account, portfolio));
  }

  private identity() {
    try { return this.owner(); } catch { return ''; }
  }

  async click(account:string, session:string, sender:string, chat:string, data:string, prompt:string) {
    if(account!==this.account || session!==route || !/^[1-9]\d{0,18}$/.test(sender) || sender!==chat ||
       this.identity()!==sender || this.notes?.collecting())return;
    const current=()=>this.identity()===sender && !this.notes?.collecting();
    const result=await installedControls(account+':'+sender)?.click(data,prompt,current);
    if(current())return result;
  }

  async dispatch(event: Message, ctx: Context) {
    if (ctx.channelId !== 'telegram' || ctx.accountId !== this.account || ctx.sessionKey !== route ||
        event.isGroup !== false || !event.messageId || (ctx.messageId && ctx.messageId !== event.messageId) ||
        (event.channel && event.channel !== ctx.channelId) || (event.sessionKey && event.sessionKey !== route)) return;
    const owner = this.identity();
    if (this.currentOwner !== owner) {
      this.notes?.clear();
      this.currentOwner = owner;
    }
    if (!/^[1-9]\d{0,18}$/.test(owner) || ctx.senderId !== owner || ctx.conversationId !== owner ||
        (event.senderId && event.senderId !== owner)) return;
    const key = owner + ':' + event.messageId;
    if (this.recent.has(key)) return { handled: true };
    const command = event.content.trim().toLowerCase();
    const controls = installedControls(this.account+':'+owner);
    if(controls && !this.notes?.accepts(command)) {
      const source=event[origin];
      if(!source || source.account!==this.account || source.session!==route || String(source.message.message_id)!==event.messageId)return;
      const raw=originalCommand(source.message,owner,source.transcript);
      if(!raw)return;
      const current=()=>this.identity()===owner && !this.notes?.collecting();
      const text=await controls.command(raw,event.messageId,current,source.send,this.read,source.effective);
      if(text===undefined)return;
      return text && current()?{handled:true,text}:{handled:true};
    }
    const quota = commands.has(command) && !this.notes?.collecting();
    if (!quota && !this.notes?.accepts(command)) return;
    this.recent.add(key);
    if (this.recent.size > 512) this.recent.delete(this.recent.values().next().value!);
    let text: string | undefined;
    if (quota) {
      try { text = formatLimits(await this.read()); } catch { text = unavailable; }
    } else text = await this.notes?.capture(command, event.content, event.body);
    if (!text) return { handled: true };
    return owner === this.identity() ? { handled: true, text } : { handled: true };
  }
}

export default {
  id: 'pantheon-dialogue',
  name: 'Pantheon dialogue',
  register(api: OpenClawPluginApi) {
    const account = api.pluginConfig?.account;
    if (typeof account !== 'string' || !/^[a-zA-Z0-9_-]{1,64}$/.test(account)) return;
    const plugin = new Dialogue(account, ownerChat, limits, request => api.runtime.subagent.forkSession(request),
      Date.now, api.config.plugins?.entries?.['pantheon-portfolio']);
    if(process.env.PANTHEON_PROFILE_FILE) Object.assign(globalThis,{[callback]:plugin.click.bind(plugin)});
    api.on('before_dispatch', (event, ctx) => plugin.dispatch(event, ctx), { priority: 9000 });
  },
} satisfies OpenClawPluginDefinition;
