import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,writeFileSync,rmSync} from 'node:fs';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {photoContext} from '../deploy/photo-context.mjs';

test('only retained DM facts can supply pixels to the current instruction', t => {
  const dir = mkdtempSync(join(tmpdir(),'photos-'));
  t.after(()=>rmSync(dir,{recursive:true}));
  const path = join(dir,'fixture');
  writeFileSync(path,'bytes');
  const source = {captions:['one','two'], messageIds:['42','43'], factIndexes:[0,1]};
  const media = source.messageIds.map(messageId => ({messageId,path,kind:'image',contentType:'image/png'}));
  const turn = (id, text, reply, account='default', current) => photoContext({dir,account,owner:'12',
    message:{message_id:id, text, reply_to_message:reply && {message_id:reply,chat:{id:12},photo:[{}]}},
    messageId:String(id), current, media: current ? media : []});
  turn(43,'',null,'default',source);
  assert.deepEqual(turn(44,'А что внизу?').media,media);
  assert.equal(turn(45,'А на втором?').photos.instructionId,'45');
  assert.equal(turn(46,'File: '+path),undefined);
  assert.deepEqual(turn(47,'А что внизу?').photos.factIndexes,[]);
  assert.deepEqual(turn(48,'добавь',42,'other').photos.factIndexes,[]);
  const reply=turn(99,'Добавь в календарь',42);
  assert.equal(reply.photos.instructionId,'99');
  assert.equal(reply.photos.instruction,'Добавь в календарь');
  assert.deepEqual(reply.media,media);
  assert.equal(turn(100,'Добавь в календарь новый созвон завтра в 15:00'),undefined);
  writeFileSync(path,'other');
  assert.deepEqual(turn(101,'Добавь',43).photos.factIndexes,[]);
});
