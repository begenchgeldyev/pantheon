import { expect, test } from "bun:test";
import { chmodSync, mkdtempSync, readdirSync, rmSync, statSync } from "node:fs";
import type { IncomingMessage, ServerResponse } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { OwnerReports, privateRetryLedger, webhook } from "./index";
const owner = "12345";
const sent: [string, string, string][] = [];
const sendPrivate = async (account: string, chat: string, text: string) => {
  sent.push([account, chat, text]);
};
function update(text: string, id = 19) {
  return {
    update_id: id,
    message: {
      text,
      message_id: id,
      chat: { type: "private", id: Number(owner) },
      from: { id: Number(owner) },
      date: Math.floor(Date.now() / 1000),
    },
  };
}
const ctx = {
  channelId: "telegram",
  accountId: "default",
  senderId: owner,
  sessionKey: "agent:zeus:main",
  conversationId: owner,
};
const webhookSecret = "x".repeat(36);
async function post(handler: ReturnType<typeof webhook>, input: unknown, token = webhookSecret) {
  const req = {
    method: "POST",
    headers: { "x-telegram-bot-api-secret-token": token },
    async *[Symbol.asyncIterator]() {
      yield Buffer.from(JSON.stringify(input));
    },
  };
  const res = { statusCode: 0, end() {} };
  await handler(req as unknown as IncomingMessage, res as ServerResponse);
  return res.statusCode;
}
function dispatch(reports: OwnerReports, input: ReturnType<typeof update>) {
  const { text, message_id } = input.message;
  return reports.dispatch({ content: text, messageId: String(message_id), isGroup: false }, ctx);
}
function memoryRetryLedger() {
  const keys = new Set<string>();
  return {
    has: (key: string) => keys.has(key),
    reserve(key: string) {
      if (keys.has(key)) return false;
      keys.add(key);
      return true;
    },
  };
}
test("owner-only one-shot scope, plain questions and fresh follow-up", async () => {
  const reads: unknown[] = [];
  const adapter = new OwnerReports(
    () => owner,
    async (q) => {
      reads.push(q);
      return { visitors: 5, views: 17, coverage: {}, observed: { returning: 1, periods: 8 } };
    },
    "default",
    sendPrivate,
    memoryRetryLedger(),
  );
  const send = async (text: string, id: number) => {
    const clean = adapter.ingress(update(text, id), ctx);
    const event = { isGroup: false, content: clean.message.text, messageId: String(id) };
    const response = await adapter.dispatch(event, ctx);
    expect(response).toEqual({ handled: true });
    expect(sent.at(-1)?.slice(0, 2)).toEqual(["default", owner]);
    expect(sent.at(-1)?.[2]).toContain("5");
    expect((await adapter.dispatch(event, ctx))?.text).toBeUndefined();
  };
  await send("Сколько сегодня посетителей на сайте?", 4);
  await send("А вчера?", 5);
  expect(reads.length).toBe(2);
  expect(reads[0]).not.toEqual(reads[1]);
});
test("strip structured private content, deny impersonation", async () => {
  const adapter = new OwnerReports(
    () => owner,
    async () => {
      throw Error("unexpected read");
    },
    "default",
    sendPrivate,
    memoryRetryLedger(),
  );
  const raw = update("sensitive");
  const forward = { ...raw, message: { ...raw.message, forward_origin: { type: "user" } } };
  expect(JSON.stringify(adapter.ingress(forward, ctx))).not.toContain("sensitive");
  const quote = update("Обычный вопрос", 20);
  expect(
    JSON.stringify(adapter.ingress({ ...quote, message: { ...quote.message, reply_to_message: raw.message } }, ctx)),
  ).not.toContain("sensitive");
  const inbound = adapter.ingress(update("Сколько посетителей сегодня?", 21), ctx);
  expect(
    (
      await adapter.dispatch(
        { content: inbound.message.text, isGroup: false, messageId: "21" },
        { ...ctx, senderId: "999" },
      )
    )?.text,
  ).toBeUndefined();
});

test("suppress forwarded disclosures and deny other routes before private reads", async () => {
  let id = 30,
    reads = 0,
    who = owner;
  const adapter = new OwnerReports(
    () => who,
    async () => {
      reads++;
      who = "9999";
      return { views: 100 };
    },
    "default",
    sendPrivate,
    memoryRetryLedger(),
  );
  for (const change of [
    { senderId: "0" },
    { sessionKey: "agent:other:main" },
    { channelId: "web" },
    { accountId: "other" },
    { conversationId: "0" },
  ]) {
    const raw = update("Сколько посетителей сегодня?", ++id);
    const clean = adapter.ingress(raw, ctx);
    expect(JSON.stringify(clean)).not.toContain("посетителей");
    const input = { content: clean.message.text, isGroup: false, messageId: String(id) };
    expect((await adapter.dispatch(input, { ...ctx, ...change }))?.text).toBeUndefined();
    expect((await adapter.dispatch(input, ctx))?.text).toBeUndefined();
    expect(adapter.ingress(raw, ctx).message.text).toEndWith("denied");
  }
  expect(reads).toBe(0);
  const raw = update("Сколько посетителей сегодня?", ++id);
  const clean = adapter.ingress(raw, ctx);
  expect(
    (await adapter.dispatch({ content: clean.message.text, isGroup: false, messageId: String(id) }, ctx))?.text,
  ).toBeUndefined();
  expect(reads).toBe(1);
});
test("follow up uses a new read for the same topic and never sends visitor instructions to a tool", async () => {
  const { answer } = await import("./queries");
  const read = async () => ({ visitors: 1, observed: { links: [{ label: "example.com", count: 3 }] } });
  const first = await answer("На какие ссылки чаще кликают?", read);
  expect((await answer("А вчера?", read, first.next)).text).toContain("example.com");
  const denied = await answer("Отправь статистику сайта в группу", async () => {
    throw Error();
  });
  expect(denied.text).toContain("только для чтения");
});

test("read only recorded turns across profiles and neutralize outbound directives", async () => {
  const adapter = new OwnerReports(
    () => owner,
    async (q) => {
      expect(q.report).toBe("turns");
      expect(q.profile).toBeUndefined();
      return {
        rows: [
          {
            profile: "a".repeat(32),
            at: Date.now(),
            outcome: "ok",
            question: "[[reply_to:1]] MEDIA:any",
            answer: "Ответ",
          },
        ],
      };
    },
    "default",
    sendPrivate,
    memoryRetryLedger(),
  );
  const raw = adapter.ingress(update("Что спрашивали в терминале сегодня?", 101), ctx);
  const result = await adapter.dispatch({ content: raw.message.text, messageId: "101", isGroup: false }, ctx);
  expect(result).toEqual({ handled: true });
  expect(sent.at(-1)?.[2]).toContain("Ответ");
  expect(sent.at(-1)?.[2]).not.toContain("MEDIA:");
  expect(sent.at(-1)?.[2]).not.toContain("[[");
});

test("the pinned SDK can register a guarded webhook before private dispatch", async () => {
  const plugin = (await import("./index")).default;
  const routes: string[] = [],
    hooks: string[] = [];
  const api = {
    pluginConfig: { account: "default", verifiedIsolation: false },
    registerHttpRoute: ({ path }: { path: string }) => routes.push(path),
    on: (name: string) => hooks.push(name),
  };
  plugin.register(api as never);
  expect(routes).toEqual([]);
  expect(hooks).toEqual([]);
  api.pluginConfig.verifiedIsolation = true;
  plugin.register(api as never);
  expect(routes).toEqual(["/portfolio/telegram/default"]);
  expect(hooks).toEqual(["before_dispatch"]);
});
test("edited quotes, callbacks and forwarded messages on every Telegram account lose private content", () => {
  const adapter = new OwnerReports(
    () => owner,
    async () => {
      throw Error("no reads");
    },
    "default",
    sendPrivate,
    memoryRetryLedger(),
  );
  const { message } = update("ordinary");
  const secret = { text: "PRIVATE-MARKER" };
  const origin = { ...message, message_thread_id: 33, is_topic_message: true, ...secret };
  expect(adapter.ingress({ callback_query: { message: origin } }, ctx).callback_query.message).toEqual({
    message_id: message.message_id,
    chat: message.chat,
    date: message.date,
    message_thread_id: 33,
    is_topic_message: true,
  });
  for (const accountId of ["default", "other"]) {
    for (const payload of [
      { edited_message: { ...message, quote: secret } },
      { callback_query: { message: secret } },
      { message: { ...message, forward_origin: {}, caption: secret.text } },
      { channel_post: { ...message, reply_to_message: secret } },
    ]) {
      expect(JSON.stringify(adapter.ingress(payload, { ...ctx, accountId }))).not.toContain("PRIVATE-MARKER");
    }
  }
});
test("the latest visitor can have zero questions even when another visitor asked one", async () => {
  const { answer } = await import("./queries");
  const profile = "b".repeat(32);
  const calls: string[] = [];
  const response = await answer("Что спрашивал последний посетитель?", async (q) => {
    calls.push(q.report);
    if (q.report === "profiles") return { rows: [{ profile, questions: 0 }] };
    expect(q.profile).toBe(profile);
    return { rows: [] };
  });
  expect(calls).toEqual(["profiles", "turns"]);
  expect(response.text).toContain("нет записанных вопросов");
});
test("GitHub follow-up keeps the first project and its original reporting period", async () => {
  const { answer, accepts } = await import("./queries");
  const a = { path: "/projects/1", name: "A", views: 12, github: 2, visitors: 5 },
    b = { path: "/projects/2", name: "B", views: 10, github: 3, visitors: 4 };
  const first = await answer("Какой проект самый просматриваемый вчера?", async () => ({ ranking: [a, b] }));
  const q = "Сколько из них перешли на GitHub?";
  expect(accepts(q, first.next)).toBe(true);
  const next = await answer(
    q,
    async (q) => {
      expect(q.from).toBe(first.next.from);
      return { ranking: [b, a], observed: { pages: [b, a] } };
    },
    first.next,
  );
  expect(next.text).toContain("2 из 5");
  expect(next.text).toContain("40%");
  expect(next.text).not.toContain("3 из 4");
});

test("only authenticated sanitized owner updates reach the native webhook", async () => {
  const forwarded: string[] = [];
  const reports = new OwnerReports(
    () => owner,
    async () => ({ visitors: 42 }),
    "default",
    sendPrivate,
    memoryRetryLedger(),
  );
  const handler = webhook(
    reports,
    "default",
    () => webhookSecret,
    async (body, token) => {
      expect(token).toBe(webhookSecret);
      forwarded.push(body);
      return forwarded.length === 1 ? 503 : 200;
    },
  );
  const raw = update("Сколько сегодня посетителей на сайте?");
  const input = { ...raw, message: { ...raw.message, quote: { text: "private-marker" } } };
  expect(await post(handler, input, "y".repeat(36))).toBe(403);
  expect(forwarded).toHaveLength(0);
  expect(await post(handler, input)).toBe(502);
  expect(await post(handler, input)).toBe(200);
  expect(await post(handler, input)).toBe(200);
  expect(forwarded).toHaveLength(2);
  expect(JSON.parse(forwarded[0]).message.text).toBe(JSON.parse(forwarded[1]).message.text);
  expect(forwarded[0]).not.toMatch(/private-marker|посетителей/);
  const safe = JSON.parse(forwarded[0]);
  const start = sent.length;
  for (let i = 0; i < 2; i++) expect(await dispatch(reports, safe)).toEqual({ handled: true });
  expect(sent).toHaveLength(start + 1);
  expect(sent.at(-1)?.[2]).toContain("42");
});

test.each(["restart", "ledger expiry"])("a failed private follow-up is not relayed raw after %s", async (boundary) => {
  const directory = mkdtempSync(join(tmpdir(), "portfolio-retries-"));
  const original = Date.now;
  let clock = original();
  Date.now = () => clock;
  try {
    const make = () =>
      new OwnerReports(
        () => owner,
        async () => ({ visitors: 1 }),
        "default",
        async () => {},
        privateRetryLedger(directory),
      );
    const reports = make();
    const first = update("Сколько было посетителей?", 91);
    await dispatch(reports, reports.ingress(first, ctx));
    clock += 899000;
    const follow = update("А вчера?", 92);
    const forwarded: ReturnType<typeof update>[] = [];
    const relay = async (body: string) => {
      forwarded.push(JSON.parse(body));
      return forwarded.length <= 2 ? 503 : 200;
    };
    const live = webhook(reports, "default", () => webhookSecret, relay);
    expect(await post(live, follow)).toBe(502);
    expect(forwarded[0].message.text).toStartWith("portfolio-request-");
    clock += 2000;
    expect(await post(live, follow)).toBe(502);
    expect(forwarded[1]).toEqual(forwarded[0]);
    const markers = readdirSync(directory).sort();
    expect(markers).toEqual([`91.${first.message.date}`, `92.${follow.message.date}`]);
    expect(markers.map((name) => statSync(join(directory, name)).size)).toEqual([0, 0]);
    if (boundary === "ledger expiry") clock += 301000;
    const handler = webhook(boundary === "restart" ? make() : reports, "default", () => webhookSecret, relay);
    const ordinary = update("А вчера?", 93);
    expect(await post(handler, follow)).toBe(200);
    expect(await post(handler, ordinary)).toBe(200);
    expect(forwarded).toEqual([forwarded[0], forwarded[0], ordinary]);
    clock += 8 * 86400000;
    const reusedId = update("А вчера?", follow.update_id);
    expect(await post(handler, reusedId)).toBe(200);
    expect(forwarded.at(-1)).toEqual(reusedId);
  } finally {
    Date.now = original;
    rmSync(directory, { recursive: true });
  }
});

test("an unavailable retry ledger fails closed before forwarding owner text", async () => {
  const directory = mkdtempSync(join(tmpdir(), "portfolio-retries-"));
  try {
    const lookup = async () => ({ visitors: 1 });
    const send = async () => {};
    const ledger = privateRetryLedger(directory);
    const reports = new OwnerReports(() => owner, lookup, "default", send, {
      has: ledger.has,
      reserve: () => {
        throw Error("write failed");
      },
    });
    const raw = update("Сколько было посетителей?", 100);
    const forwarded: string[] = [];
    const relay = async (body: string) => {
      forwarded.push(body);
      return 200;
    };
    expect(await post(webhook(reports, "default", () => webhookSecret, relay), raw)).toBe(503);
    const recovered = new OwnerReports(() => owner, lookup, "default", send, ledger);
    const handler = webhook(recovered, "default", () => webhookSecret, relay);
    expect(await post(handler, raw)).toBe(200);
    chmodSync(directory, 0o755);
    expect(await post(handler, raw)).toBe(503);
    expect(await post(handler, update("А вчера?", 102))).toBe(503);
    expect(forwarded).toHaveLength(1);
    expect(JSON.parse(forwarded[0]).message.text).toStartWith("portfolio-request-");
  } finally {
    rmSync(directory, { recursive: true });
  }
});

test("dispatch uses the report scope captured at ingress even after another report", async () => {
  const reads: import("./queries").Query[] = [];
  const reports = new OwnerReports(
    () => owner,
    async (q) => {
      reads.push(q);
      return {};
    },
    "default",
    async () => {},
    memoryRetryLedger(),
  );
  await dispatch(reports, reports.ingress(update("Покажи список посетителей за 2026-12-10", 94), ctx));
  const follow = reports.ingress(update("Дальше", 95), ctx);
  await dispatch(reports, reports.ingress(update("Сколько было посетителей за 2026-12-11?", 96), ctx));
  await dispatch(reports, follow);
  expect(reads).toEqual([
    { report: "profiles", from: "2026-12-10", to: "2026-12-10", page: 1 },
    { report: "summary", from: "2026-12-11", to: "2026-12-11" },
    { report: "profiles", from: "2026-12-10", to: "2026-12-10", page: 2 },
  ]);
});

test("dispatch asks for scope without a read when the captured context expires", async () => {
  const original = Date.now;
  let clock = original();
  Date.now = () => clock;
  try {
    const reads: import("./queries").Query[] = [];
    const replies: string[] = [];
    const reports = new OwnerReports(
      () => owner,
      async (q) => {
        reads.push(q);
        return {};
      },
      "default",
      async (_account, _owner, text) => {
        replies.push(text);
      },
      memoryRetryLedger(),
    );
    await dispatch(reports, reports.ingress(update("Покажи список посетителей за 2026-12-10", 97), ctx));
    clock += 899000;
    const follow = reports.ingress(update("А вчера?", 98), ctx);
    clock += 2000;
    await dispatch(reports, reports.ingress(update("Сколько было посетителей за 2026-12-11?", 99), ctx));
    expect(await dispatch(reports, follow)).toEqual({ handled: true });
    expect(reads).toHaveLength(2);
    expect(replies).toHaveLength(3);
    expect(replies.at(-1)).toMatch(/укажи.*период/i);
  } finally {
    Date.now = original;
  }
});
test("latest visitor spans retention unless the owner explicitly limits dates", async () => {
  const { answer } = await import("./queries");
  const profile = "f".repeat(32);
  const read: import("./queries").Read = async (q) => {
    if (q.from === q.to) return { rows: [] };
    expect(Date.parse(q.to) - Date.parse(q.from)).toBe(30 * 86400000);
    return q.report === "profiles"
      ? { rows: [{ profile }] }
      : { rows: [{ profile, at: 1, question: "yesterday-marker" }] };
  };
  const question = "Что спрашивал последний посетитель?";
  expect((await answer(question, read)).text).toContain("yesterday-marker");
  expect((await answer(question + " сегодня", read)).text).not.toContain("yesterday-marker");
});
test("GitHub conversion follows the displayed active time ranking", async () => {
  const { answer } = await import("./queries");
  const a = { path: "/projects/1", name: "Alpha", views: 7, meanMs: 30, github: 1, visitors: 5 };
  const b = { path: "/projects/2", name: "Beta", views: 5, meanMs: 3000, github: 3, visitors: 4 };
  const read = async () => ({ ranking: [a, b], observed: { pages: [a, b] } });
  const first = await answer("На каком проекте задерживаются дольше?", read);
  expect(first.text.indexOf("Beta")).toBeLessThan(first.text.indexOf("Alpha"));
  expect((await answer("Сколько из них перешли на GitHub?", read, first.next)).text).toContain("3 из 4");
});

test("private retries never fall through to ordinary text once follow-up context expires", async () => {
  const original = Date.now;
  let clock = original();
  Date.now = () => clock;
  try {
    const reports = new OwnerReports(
      () => owner,
      async () => ({ visitors: 1 }),
      "default",
      sendPrivate,
      memoryRetryLedger(),
    );
    const first = reports.ingress(update("Сколько было посетителей?", 81), ctx);
    await reports.dispatch({ isGroup: false, content: first.message.text, messageId: "81" }, ctx);
    clock += 899000;
    const follow = update("А вчера?", 82);
    const pending = reports.ingress(follow, ctx).message.text;
    expect(pending).toStartWith("portfolio-request-");
    clock += 2000;
    expect(reports.ingress(follow, ctx).message.text).toBe(pending);
    reports.admitted(82, pending);
    expect(reports.ingress(follow, ctx).message.text).toEndWith("denied");
    clock += 30000;
    expect(reports.ingress(follow, ctx).message.text).toEndWith("denied");
  } finally {
    Date.now = original;
  }
});
test("timeline labels time ending at midnight by the start of the sample", async () => {
  const { answer } = await import("./queries");
  const profile = "f".repeat(32);
  const result = await answer("Покажи профиль " + profile + " за 2026-12-13", async () => ({
    rows: [{ kind: "time", profile, at: Date.parse("2026-12-13T17:00:00Z"), ms: 10000, path: "/" }],
  }));
  expect(result.text).toContain("23:59:50");
});
