import { timingSafeEqual } from "node:crypto";
import type { IncomingMessage, ServerResponse } from "node:http";
import { closeSync, constants, fstatSync, fsyncSync, lstatSync, openSync, readFileSync, type Stats } from "node:fs";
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
type Pending = { owner: string; id: string; expires: number; text: string; prior?: Context };
type RetryLedger = { has(key: string): boolean; reserve(key: string): boolean };
const placeholder = "portfolio-request-";
const blocked: { handled: true; text?: string } = { handled: true };
const object = (value: unknown): value is Record<string, unknown> => !!value && typeof value === "object";
const route = "agent:zeus:main";

export function privateRetryLedger(directory: string): RetryLedger {
  const marker = (key: string) => {
    if (!/^-?\d+\.-?\d+$/.test(key)) throw Error("Invalid retry key");
    return directory + "/" + key;
  };
  const verify = (s: Stats) => {
    if (!s.isDirectory() || s.uid !== process.getuid?.() || (s.mode & 0o777) !== 0o700)
      throw Error("Invalid retry ledger");
  };
  return {
    has(key) {
      verify(lstatSync(directory));
      return lstatSync(marker(key), { throwIfNoEntry: false }) !== undefined;
    },
    reserve(key) {
      const dir = openSync(directory, constants.O_RDONLY | constants.O_DIRECTORY | constants.O_NOFOLLOW);
      try {
        verify(fstatSync(dir));
        let fd: number;
        try {
          fd = openSync(marker(key), constants.O_WRONLY | constants.O_CREAT | constants.O_EXCL, 0o600);
        } catch (error) {
          if ((error as NodeJS.ErrnoException).code === "EEXIST") return false;
          throw error;
        }
        try {
          fsyncSync(fd);
          fsyncSync(dir);
          return true;
        } finally {
          closeSync(fd);
        }
      } finally {
        closeSync(dir);
      }
    },
  };
}

function stripQuoted(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(stripQuoted);
  if (!object(value)) return value;
  if (Object.keys(value).some((k) => k.startsWith("forward_")) || value.is_automatic_forward) return {};
  return Object.fromEntries(
    Object.entries(value)
      .filter(
        ([key]) => !["external_reply", "reply_to_message", "quote", "reply_to_story", "pinned_message"].includes(key),
      )
      .map(([key, v]) => [key, stripQuoted(v)]),
  );
}

type PrivateSender = (account: string, owner: string, text: string) => Promise<void>;

// Bypass the gateway's outbound transcript mirror and Telegram prompt cache.
async function sendPrivate(account: string, owner: string, text: string) {
  const token = privateValue(".config/pantheon/portfolio-bot-" + account);
  if (!/^[1-9]\d{3,19}:[A-Za-z0-9_-]{30,128}$/.test(token)) throw Error("Invalid configuration");
  const response = await fetch("https://api.telegram.org/bot" + token + "/sendMessage", {
    method: "POST",
    redirect: "error",
    cache: "no-store",
    signal: AbortSignal.timeout(8000),
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ chat_id: owner, text, protect_content: true, link_preview_options: { is_disabled: true } }),
  });
  const receipt = await response.json();
  if (!response.ok || receipt?.ok !== true || String(receipt.result?.chat?.id) !== owner)
    throw Error("Unconfirmed delivery");
}

export class OwnerReports {
  private pending = new Map<string, Pending>();
  private recent = new Map<number, { expires: number; key: string; admitted: boolean }>();
  private prior?: Context;
  private lastOwner?: string;
  constructor(
    private owner: () => string,
    private lookup: Read,
    private account: string,
    private send: PrivateSender,
    private retries: RetryLedger,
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
    if (ctx.channelId !== "telegram" || !object(input)) return input;
    if (object(input.callback_query)) {
      const { message: origin, ...callback_query } = input.callback_query;
      const ref =
        object(origin) && object(origin.chat)
          ? {
              message_id: origin.message_id,
              chat: origin.chat,
              date: origin.date,
              message_thread_id: origin.message_thread_id,
              is_topic_message: origin.is_topic_message,
            }
          : undefined;
      return { update_id: input.update_id, callback_query: stripQuoted({ ...callback_query, message: ref }) } as T;
    }
    const raw = input.message;
    if (!object(raw) || !object(raw.chat) || !object(raw.from)) return stripQuoted(input) as T;
    const owner = this.identity();
    const direct = raw.chat.type === "private" && String(raw.chat.id) === String(raw.from.id) && ctx.accountId === this.account;
    const mine = direct && owner && String(raw.from.id) === owner;
    const now = Date.now();
    for (const [k, v] of this.pending) if (v.expires <= now) this.pending.delete(k);
    for (const [k, v] of this.recent) if (v.expires <= now) this.recent.delete(k);
    const sanitized = (text: string) =>
      ({
        update_id: input.update_id,
        message: { message_id: raw.message_id, chat: raw.chat, from: raw.from, date: raw.date, text },
      }) as T;
    if (
      Object.keys(raw).some((k) => k.startsWith("forward_")) ||
      raw.is_automatic_forward ||
      raw.via_bot ||
      raw.sender_chat
    )
      return sanitized(placeholder + "denied");
    const update =
      typeof input.update_id === "number" && Number.isSafeInteger(input.update_id) ? input.update_id : undefined;
    const date = typeof raw.date === "number" && Number.isSafeInteger(raw.date) ? raw.date : undefined;
    const retryKey = direct && update !== undefined ? `${update}.${date ?? 0}` : undefined;
    const previous = retryKey === undefined || update === undefined ? undefined : this.recent.get(update);
    const reserved = retryKey !== undefined && this.retries.has(retryKey);
    const fresh =
      Number.isSafeInteger(raw.message_id) && date !== undefined && Math.abs(now - date * 1000) <= 120000;
    if (previous || reserved) {
      const request = previous && !previous.admitted ? this.pending.get(previous.key) : undefined;
      if (
        reserved &&
        mine &&
        !raw.from.is_bot &&
        fresh &&
        previous &&
        request &&
        request.owner === owner &&
        request.id === String(raw.message_id) &&
        request.text === raw.text
      )
        return sanitized(previous.key);
      return sanitized(placeholder + "denied");
    }
    const prior = mine && this.prior && this.prior.expires > now ? this.prior : undefined;
    if (typeof raw.text !== "string" || !accepts(raw.text, prior))
      return { update_id: input.update_id, message: stripQuoted(raw) } as T;
    if (!mine || !owner || raw.from.is_bot || update === undefined || retryKey === undefined)
      return sanitized(placeholder + "denied");
    if (!this.retries.reserve(retryKey) || !fresh || this.pending.size >= 32 || this.recent.size >= 512)
      return sanitized(placeholder + "denied");
    const key = placeholder + crypto.randomUUID();
    this.recent.set(update, { expires: now + 300000, key, admitted: false });
    this.pending.set(key, {
      owner,
      text: raw.text,
      id: String(raw.message_id),
      expires: now + 30000,
      prior: prior && { ...prior },
    });
    setTimeout(() => this.pending.delete(key), 30000).unref();
    return sanitized(key);
  }
  admitted(update: number, key: unknown) {
    const entry = this.recent.get(update);
    if (entry && entry.key === key) entry.admitted = true;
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
    let text: string;
    let next: Context | undefined;
    try {
      if (item.prior && item.prior.expires <= Date.now()) {
        text = "Срок действия контекста истёк. Укажи тему отчёта и период заново.";
      } else {
        const result = await answer(
          item.text,
          (q) => {
            if (!valid()) throw Error("Expired");
            return this.lookup(q);
          },
          item.prior,
        );
        next = result.next;
        // Visitor text must stay literal even when the channel parses delivery directives.
        text = result.text.replace(/\[\[/g, "[\u200b[").replace(/MEDIA:/gi, "MEDIA\u200b:");
      }
    } catch {
      text = "Не удалось получить отчёт. Проверь период и доступность сайта.";
    }
    if (!valid()) return blocked;
    try {
      await this.send(this.account, item.owner, text);
      if (valid() && next) this.prior = next;
    } catch {
      // A transport failure can mean Telegram accepted the message. Never replay it.
      console.warn("Portfolio report delivery unconfirmed");
    }
    return blocked;
  }
}

type Relay = (body: string, secret: string) => Promise<number>;
async function relay(body: string, secret: string) {
  const response = await fetch("http://127.0.0.1:18789/telegram-webhook", {
    method: "POST",
    redirect: "error",
    headers: { "content-type": "application/json", "x-telegram-bot-api-secret-token": secret },
    body,
    signal: AbortSignal.timeout(10000),
  });
  await response.body?.cancel();
  return response.status;
}

// Runs ahead of Telegram's durable ingress on the pinned OpenClaw release.
export function webhook(reports: OwnerReports, accountId: string, secret: () => string, forward: Relay = relay) {
  return async (req: IncomingMessage, res: ServerResponse) => {
    const finish = (status: number) => {
      res.statusCode = status;
      res.end();
    };
    try {
      if (req.method !== "POST") return finish(405);
      const key = secret();
      const raw = req.headers["x-telegram-bot-api-secret-token"];
      if (
        !/^[A-Za-z0-9_-]{32,256}$/.test(key) ||
        typeof raw !== "string" ||
        Buffer.byteLength(raw) !== key.length ||
        !timingSafeEqual(Buffer.from(raw), Buffer.from(key))
      )
        return finish(403);
      const chunks: Buffer[] = [];
      let size = 0;
      for await (const chunk of req) {
        size += chunk.length;
        if (size > 1048576) return finish(413);
        chunks.push(Buffer.from(chunk));
      }
      const input = JSON.parse(Buffer.concat(chunks).toString("utf8"));
      if (!object(input) || typeof input.update_id !== "number" || !Number.isSafeInteger(input.update_id))
        return finish(400);
      const safe = reports.ingress(input, { accountId, channelId: "telegram" });
      if (object(safe.message) && safe.message.text === placeholder + "denied") return finish(200);
      const status = await forward(JSON.stringify(safe), key);
      if (status !== 200 && status !== 204) return finish(502);
      if (object(safe.message)) reports.admitted(input.update_id, safe.message.text);
      finish(200);
    } catch {
      finish(503);
    }
  };
}

export default {
  id: "pantheon-portfolio",
  name: "Pantheon portfolio",
  register(api: OpenClawPluginApi) {
    const config = api.pluginConfig;
    if (config?.verifiedIsolation !== true || typeof config.account !== "string" || !config.account) return;
    const accounts = [config.account, ...(Array.isArray(config.additionalAccounts) ? config.additionalAccounts : [])];
    if (!accounts.every((id) => typeof id === "string" && /^[a-zA-Z0-9_-]{1,64}$/.test(id))) return;
    const reports = new OwnerReports(
      () => privateValue("bin/remind-impl/owner-chat"),
      read,
      config.account,
      sendPrivate,
      privateRetryLedger(homedir() + "/.config/pantheon/portfolio-retries-" + config.account),
    );
    const ids = [...new Set(accounts)];
    function secret(id: string) {
      const keys = ids.map((account) => privateValue(".config/pantheon/portfolio-webhook-" + account));
      if (new Set(keys).size !== keys.length) throw Error("Duplicate Telegram account secret");
      return keys[ids.indexOf(id)];
    }
    for (const id of ids) {
      api.registerHttpRoute({
        path: "/portfolio/telegram/" + id,
        auth: "plugin",
        match: "exact",
        handler: webhook(reports, id, () => secret(id)),
      });
    }
    api.on("before_dispatch", (event, ctx) => reports.dispatch(event, ctx), { priority: 10000 });
  },
} satisfies OpenClawPluginDefinition;
