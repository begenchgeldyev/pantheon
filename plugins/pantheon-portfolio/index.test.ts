import { expect, test } from "bun:test";
import { OwnerReports } from "./index";
const owner = "12345";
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
  );
  const send = async (text: string, id: number) => {
    const clean = adapter.ingress(update(text, id), ctx);
    const event = { isGroup: false, content: clean.message.text, messageId: String(id) };
    const response = await adapter.dispatch(event, ctx);
    expect(response?.text).toContain("5");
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
  );
  const raw = adapter.ingress(update("Что спрашивали в терминале сегодня?", 101), ctx);
  const result = await adapter.dispatch({ content: raw.message.text, messageId: "101", isGroup: false }, ctx);
  expect(result?.text).toContain("Ответ");
  expect(result?.text).not.toContain("MEDIA:");
  expect(result?.text).not.toContain("[[");
});
