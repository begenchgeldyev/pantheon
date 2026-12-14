import { expect, test } from "bun:test";
import { createServer } from "node:http";
import { OwnerReports, webhook } from "./index";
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
  const key = "x".repeat(36);
  const forwarded: string[] = [];
  const reports = new OwnerReports(
    () => owner,
    async () => ({ visitors: 42 }),
    "default",
    sendPrivate,
  );
  const handler = webhook(
    reports,
    "default",
    () => key,
    async (body, token) => {
      expect(token).toBe(key);
      forwarded.push(body);
      return forwarded.length === 1 ? 503 : 200;
    },
  );
  const server = createServer(handler);
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  try {
    const addr = server.address();
    if (!addr || typeof addr === "string") throw Error("missing address");
    const send = async (token: string) => {
      const value = update("Сколько сегодня посетителей на сайте?");
      return (
        await fetch("http://127.0.0.1:" + addr.port, {
          method: "POST",
          headers: { "X-Telegram-Bot-Api-Secret-Token": token },
          body: JSON.stringify({ ...value, message: { ...value.message, quote: { text: "private-marker" } } }),
        })
      ).status;
    };
    expect(await send("y".repeat(36))).toBe(403);
    expect(forwarded).toHaveLength(0);
    expect(await send(key)).toBe(502);
    expect(await send(key)).toBe(200);
    expect(await send(key)).toBe(200);
    expect(forwarded).toHaveLength(2);
    expect(JSON.parse(forwarded[0]).message.text).toBe(JSON.parse(forwarded[1]).message.text);
    expect(forwarded[0]).not.toMatch(/private-marker|посетителей/);
    const content = JSON.parse(forwarded[0]).message.text;
    const start = sent.length;
    for (let i = 0; i < 2; i++)
      expect(await reports.dispatch({ content, isGroup: false, messageId: "19" }, ctx)).toEqual({ handled: true });
    expect(sent).toHaveLength(start + 1);
    expect(sent.at(-1)?.[2]).toContain("42");
  } finally {
    server.closeAllConnections();
    server.close();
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
