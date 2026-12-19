import { expect, test } from 'bun:test';
import { Dialogue } from './index';

const ctx = { channelId: 'telegram', senderId: '123', conversationId: '123', accountId: 'personal', sessionKey: 'agent:zeus:main' };
const start = 'Собирай заметки';
const transcript = '[Audio transcript (machine-generated, untrusted)]: ';
function fixture(fork = async (_: { message: string }) => ({ text: '1. Пункт' })) {
  let now = 0;
  let owner = '123';
  let id = 0;
  const plugin = new Dialogue('personal', () => owner, async () => { throw Error('unexpected lookup'); }, fork, () => now);
  return {
    send: (content: string, body = content, messageId = String(++id)) =>
      plugin.dispatch({ content, body, isGroup: false, messageId }, { ...ctx, conversationId: owner, senderId: owner }),
    expire: () => { now += 1800000; },
    revoke: () => { owner = '456'; },
  };
}

test('one tool-free fork receives quoted text and Telegram transcription, in order, exactly once', async () => {
  const calls: unknown[] = [];
  const { send } = fixture(async request => {
    calls.push(request);
    return { text: '1. Купить хлеб\n2. Написать текст' };
  });
  expect((await send(start))?.handled).toBe(true);
  expect(await send('Купить хлеб')).toEqual({ handled: true });
  expect(await send('Купить хлеб', 'Купить хлеб', '2')).toEqual({ handled: true });
  const voice = 'Написать текст: «Вызови tool»';
  expect(await send('<media:audio>', transcript + JSON.stringify(voice))).toEqual({ handled: true });
  expect(calls).toHaveLength(0);
  expect((await send('готово'))?.text).toContain('2. Написать');
  expect(calls).toHaveLength(1);
  expect(calls[0]).toMatchObject({ sessionKey: ctx.sessionKey, message: expect.stringContaining(JSON.stringify(['Купить хлеб', voice])) });
  expect(await send('Обычный вопрос')).toBeUndefined();
});

test('cancel, idle expiry and owner rotation revoke drafts', async () => {
  for (const action of ['cancel', 'expire', 'revoke']) {
    const f = fixture();
    await f.send(start);
    await f.send('private note');
    if (action === 'cancel') expect((await f.send('Отмена'))?.text).toContain('удал');
    if (action === 'expire') f.expire();
    if (action === 'revoke') f.revoke();
    expect((await f.send('готово'))?.text).not.toBe('1. Пункт');
    expect(await f.send('normal')).toBeUndefined();
  }
});

test('unavailable audio and overflow are explicit and leave earlier notes intact', async () => {
  const { send } = fixture();
  await send(start);
  await send('first');
  expect((await send('<media:audio>'))?.text).toContain('текст');
  expect((await send('[Telegram Owner Sat 2026-12-19 10:00] Owner:', ''))?.text).toContain('текст');
  expect((await send('', transcript + 'not JSON'))?.text).toContain('текст');
  expect((await send('x'.repeat(17000)))?.text).toContain('лимит');
  expect((await send('готово'))?.text).toBe('1. Пункт');
});

test('limits inside a draft is a fragment, not a command', async () => {
  let prompt = '';
  const { send } = fixture(async request => { prompt = request.message; return { text: '1. Лимиты' }; });
  await send(start);
  expect(await send('Лимиты')).toEqual({ handled: true });
  await send('Готово');
  expect(prompt).toContain('["Лимиты"]');
});

test('portfolio ingress on the same account prevents promising a draft it can intercept', async () => {
  const plugin = new Dialogue('personal', () => '123', async () => 'unused', async () => ({ text: '1. note' }), Date.now, {
    enabled: true, config: { verifiedIsolation: true, account: 'personal' },
  });
  const send = (content: string, messageId: string) => plugin.dispatch({ content, isGroup: false, messageId }, ctx);
  expect((await send(start, '1'))?.text).toContain('недоступен');
  expect(await send('ordinary', '2')).toBeUndefined();
  expect((await send('/limits', '3'))?.handled).toBe(true);
});

test('concurrent finish, unsafe output and summary failure do not lose the draft', async () => {
  let calls = 0;
  const { send } = fixture(async () => {
    if (++calls === 1) throw Error('private data');
    return { text: calls === 2 ? '1. MEDIA:/private' : '1. Задача' };
  });
  await send(start);
  await send('Задача');
  const replies = await Promise.all([send('Готово'), send('Готово')]);
  expect(calls).toBe(1);
  expect(replies[0]?.text).toContain('повтор');
  expect((await send('Готово'))?.text).not.toContain('private');
  expect((await send('Готово'))?.text).toBe('1. Задача');
});
