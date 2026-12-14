import { closeSync, constants, fstatSync, openSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import type { OpenClawPluginApi, OpenClawPluginDefinition } from "openclaw/plugin-sdk/plugin-entry";
import { accepts, answer, type Context, type Query, type Read, type Result } from "./queries";

function privateValue(path: string) {
  const fd = openSync(homedir() + "/" + path, constants.O_RDONLY | constants.O_NOFOLLOW);
  try {
    const s = fstatSync(fd);
    if (!s.isFile() || s.uid !== process.getuid?.() || s.mode & 0o077 || s.size > 1024)
      throw Error("Invalid configuration");
    return readFileSync(fd, "utf8").trim();
  } finally {
    closeSync(fd);
  }
}

async function read(q: Query): Promise<Result> {
  const key = privateValue(".config/pantheon/portfolio-token");
  if (!/^[!-~]{32,1024}$/.test(key)) throw Error("Invalid configuration");
  const response = await fetch("https://begenchgeldyev.com/api/pantheon/analytics", {
    method: "POST",
    headers: { authorization: "Bearer " + key, "content-type": "application/json" },
    body: JSON.stringify(q),
    redirect: "error",
    signal: AbortSignal.timeout(8000),
    cache: "no-store",
  });
  if (!response.ok || !response.body || !response.headers.get("content-type")?.startsWith("application/json"))
    throw Error("Unavailable");
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.length;
    if (size > 1048576) {
      await reader.cancel();
      throw Error("Oversized report");
    }
    chunks.push(value);
  }
  const r = JSON.parse(Buffer.concat(chunks).toString("utf8"));
  if (r.version !== 1 || r.zone !== "Asia/Tomsk" || r.from !== q.from || r.to !== q.to || r.report !== q.report)
    throw Error("Incompatible report");
  return r;
}

type Channel = { accountId?: string; channelId?: string };
type Delivery = Channel & { senderId?: string; conversationId?: string; sessionKey?: string; messageId?: string };
type Message = {
  content: string;
  isGroup?: boolean;
  messageId?: string;
  senderId?: string;
  sessionKey?: string;
  channel?: string;
};
type Pending = { owner: string; id: string; expires: number; text: string };
const placeholder = "portfolio-request-";
const blocked: { handled: true; text?: string } = { handled: true };
const object = (value: unknown): value is Record<string, unknown> => !!value && typeof value === "object";
const route = "agent:zeus:main";

export class OwnerReports {
  private pending = new Map<string, Pending>();
  private recent = new Map<number, number>();
  private prior?: Context;
  private lastOwner?: string;
  constructor(
    private owner: () => string,
    private lookup: Read,
    private account: string,
  ) {}
  private identity() {
    try {
      const id = this.owner();
      if (id !== this.lastOwner) {
        this.lastOwner = id;
        this.prior = undefined;
        this.pending.clear();
      }
      if (/^[1-9]\d{0,18}$/.test(id)) return id;
    } catch {}
  }
  ingress<T>(input: T, ctx: Channel): T {
    if (ctx.channelId !== "telegram" || ctx.accountId !== this.account || !object(input)) return input;
    const raw = input.message;
    if (!object(raw) || !object(raw.chat) || !object(raw.from)) return input;
    const owner = this.identity();
    const mine = owner && String(raw.chat.id) === owner && raw.chat.type === "private" && String(raw.from.id) === owner;
    const now = Date.now();
    for (const [k, v] of this.pending) if (v.expires <= now) this.pending.delete(k);
    for (const [k, v] of this.recent) if (v <= now) this.recent.delete(k);
    const message = { ...raw };
    for (const k of ["reply_to_message", "external_reply", "quote", "reply_to_story", "pinned_message"])
      delete message[k];
    const sanitized = (text: string) =>
      ({
        ...input,
        message: { message_id: raw.message_id, chat: raw.chat, from: raw.from, date: raw.date, text },
      }) as T;
    if (
      Object.keys(raw).some((k) => k.startsWith("forward_")) ||
      raw.is_automatic_forward ||
      raw.via_bot ||
      raw.sender_chat
    )
      return sanitized(placeholder + "denied");
    if (typeof raw.text !== "string" || !accepts(raw.text, mine ? this.prior : undefined)) return { ...input, message };
    if (!mine || !owner || raw.from.is_bot) return sanitized(placeholder + "denied");
    const update = input.update_id;
    if (
      typeof update !== "number" ||
      !Number.isSafeInteger(update) ||
      !Number.isSafeInteger(raw.message_id) ||
      typeof raw.date !== "number" ||
      Math.abs(now - raw.date * 1000) > 120000 ||
      this.recent.has(update) ||
      this.pending.size >= 32 ||
      this.recent.size >= 512
    )
      return sanitized(placeholder + "denied");
    this.recent.set(update, now + 300000);
    const key = placeholder + crypto.randomUUID();
    this.pending.set(key, { owner, text: raw.text, id: String(raw.message_id), expires: now + 30000 });
    setTimeout(() => this.pending.delete(key), 30000).unref();
    return sanitized(key);
  }
  async dispatch(event: Message, ctx: Delivery) {
    const key = event.content?.trim();
    if (!key?.startsWith(placeholder)) return;
    const item = this.pending.get(key);
    this.pending.delete(key);
    if (!item) return blocked;
    const valid = () =>
      item.expires > Date.now() &&
      item.owner === this.identity() &&
      ctx.channelId === "telegram" &&
      ctx.accountId === this.account &&
      ctx.senderId === item.owner &&
      ctx.conversationId === item.owner &&
      ctx.sessionKey === route &&
      event.isGroup === false &&
      event.messageId === item.id &&
      (!ctx.messageId || ctx.messageId === item.id) &&
      (!event.senderId || event.senderId === item.owner) &&
      (!event.sessionKey || event.sessionKey === route) &&
      (!event.channel || event.channel === "telegram");
    if (!valid()) return blocked;
    try {
      const prior = this.prior && this.prior.expires > Date.now() ? this.prior : undefined;
      const result = await answer(
        item.text,
        (q) => {
          if (!valid()) throw Error("Expired");
          return this.lookup(q);
        },
        prior,
      );
      if (!valid()) return blocked;
      this.prior = result.next;
      // Visitor text must stay literal even when the channel parses delivery directives.
      const text = result.text.replace(/\[\[/g, "[\u200b[").replace(/MEDIA:/gi, "MEDIA\u200b:");
      return { handled: true, text };
    } catch {
      return valid()
        ? { handled: true, text: "Не удалось получить отчёт. Проверь период и доступность сайта." }
        : blocked;
    }
  }
}

export default {
  id: "pantheon-portfolio",
  name: "Pantheon portfolio",
  register(api: OpenClawPluginApi) {
    const config = api.pluginConfig;
    if (config?.verifiedIsolation !== true || typeof config.account !== "string" || !config.account) return;
    const reports = new OwnerReports(() => privateValue("bin/remind-impl/owner-chat"), read, config.account);
    api.on("before_channel_ingress", (event, ctx) => ({ event: reports.ingress(event.event, ctx) }), {
      priority: 10000,
    });
    api.on("before_dispatch", (event, ctx) => reports.dispatch(event, ctx), { priority: 10000 });
  },
} satisfies OpenClawPluginDefinition;
