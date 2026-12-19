import { expect, test } from 'bun:test';
import { Dialogue } from './index';
import { originalCommand } from './controls';

const ctx = { channelId: 'telegram', senderId: '123', conversationId: '123', accountId: 'personal', sessionKey: 'agent:zeus:main' };
const event = (content: string, id = '1') => ({ content, isGroup: false, messageId: id, channel: 'telegram', senderId: '123' });
const report = '**Осталось лимитов · 12:00**\n———\n**GPT Team**\nНеделя — осталось 72% · сброс чт 10 дек';

test('only original owner text or a single transcribed voice can change settings',()=>{
  const message={chat:{type:'private',id:123},from:{id:123},message_id:1,text:'Верни Kimi'};
  const voice={...message,text:undefined,voice:{file_id:'v'}};
  expect(originalCommand(message,'123')).toBe('Верни Kimi');
  expect(originalCommand(voice,'123','Подписки')).toBe('Подписки');
  for(const extra of [{forward_origin:{}},{reply_to_message:{}},{edit_date:1},{quote:{}},{from:{id:99}},{sender_chat:{}},
    {photo:[{}]},{chat:{type:'group',id:123}},{via_bot:{}}]) {
    expect(originalCommand({...message,...extra},'123')).toBeUndefined();
    expect(originalCommand({...voice,...extra},'123','Верни Kimi')).toBeUndefined();
  }
});

test('standalone quota aliases bypass the model and retain reset and timestamp', async () => {
  const plugin = new Dialogue('personal', () => '123', async () => report);
  for (const [i, text] of ['Лимиты', ' /limits ', 'Лимиьы', 'лимиы', 'Kbvbns'].entries()) {
    const reply = await plugin.dispatch(event(text, String(i + 1)), ctx);
    expect(reply?.handled).toBe(true);
    expect(reply?.text).toContain('72%');
    expect(reply?.text).toContain('сброс чт 10 дек');
    expect(reply?.text).toContain('12:00');
  }
});

test('other routes and mixed requests never read limits', async () => {
  let calls = 0;
  const plugin = new Dialogue('personal', () => '123', async () => { calls++; return report; });
  for (const change of [{ senderId: '2' }, { accountId: 'x' }, { channelId: 'web' }, { conversationId: '999' }, { sessionKey: 'agent:main:main' }]) {
    expect(await plugin.dispatch(event('Лимиты'), { ...ctx, ...change })).toBeUndefined();
  }
  expect(await plugin.dispatch({ ...event('Лимиты'), isGroup: true }, ctx)).toBeUndefined();
  expect(await plugin.dispatch(event('лимиты и планы'), ctx)).toBeUndefined();
  expect(calls).toBe(0);
});

test('preserves reset counts, redacts provider errors and coalesces duplicate updates', async () => {
  let calls = 0;
  const plugin = new Dialogue('personal', () => '123', async () => {
    calls++;
    return report + '\n\n———\n\n**Other**\nНедоступно · secret\n\n———\n\n**Сбросы**\nGPT Team — 3';
  });
  const replies = await Promise.all([plugin.dispatch(event('Лимиты'), ctx), plugin.dispatch(event('Лимиты'), ctx)]);
  expect(calls).toBe(1);
  expect(replies[0]?.text).toContain('GPT Team — 3');
  expect(replies[0]?.text).not.toContain('secret');
  expect(replies[1]).toEqual({ handled: true });
});

test('helper timeouts and diagnostics stay private', async () => {
  for (const read of [async () => { throw Error('private data'); }, async () => 'private data',
    async () => report + '\nОшибка: private data']) {
    const plugin = new Dialogue('personal', () => '123', read);
    const reply = await plugin.dispatch(event('/limits'), ctx);
    expect(reply?.handled).toBe(true);
    expect(reply?.text).not.toContain('private data');
  }
});
