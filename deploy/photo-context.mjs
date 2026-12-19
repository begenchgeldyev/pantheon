import { createHash, randomUUID } from 'node:crypto';
import { closeSync, constants, fstatSync, openSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const digest = value => createHash('sha256').update(value).digest('hex');
function fingerprint(path) {
  const fd = openSync(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  try {
    const stat = fstatSync(fd);
    if (!stat.isFile() || !stat.size || stat.size > 20 * 1024 ** 2) throw Error('unavailable');
    return digest(readFileSync(fd));
  } finally { closeSync(fd); }
}

// Store only the original inbound references, never a second copy of the media.
// The caller admits just one owner DM and one session before accessing the index.
export function photoContext({dir, account, owner, message, messageId, current, media}) {
  const path = join(dir, `photos-${digest(JSON.stringify([account,owner]))}.json`);
  const reply = message.reply_to_message;
  const text = message.text ?? '';
  const reference = text.trim().replace(/[.?!]+$/, '').trim();
  const followup = /^(?:а )?(?:(?:что |что там |посмотри )?(?:внизу|наверху|сверху|слева|справа|на (?:первом|втором|третьем)|второе|на (?:этом |той )?(?:фото|снимке|скрине|картинке))|что там написано|добавь (?:это )?в календарь)$/iu.test(reference);
  const missing = {photos:{captions:[''],messageIds:[],factIndexes:[]},media:[]};
  let state = {groups:[]};
  try {
    try { state = JSON.parse(readFileSync(path,'utf8')); }
    catch (e) { if (e.code !== 'ENOENT') throw e; }
    const target = reply && state.groups.find(g => g.photos.messageIds.includes(String(reply.message_id)));
    const replyImage = reply?.photo?.length || reply?.document?.mime_type?.startsWith('image/');
    const save = active => {
      const tmp = `${path}.${randomUUID()}`;
      writeFileSync(tmp, JSON.stringify({active,groups:state.groups.slice(-64)}), {mode:0o600,flag:'wx'});
      renameSync(tmp,path);
    };
    if (current) {
      if (!current.factIndexes.length || target || replyImage || message.external_reply) {
        save(null);
        return missing;
      }
      const facts = current.factIndexes.map(i=>media[i]);
      const photos = {...current, factIndexes:facts.map((_,i)=>i)};
      state.groups = state.groups.filter(g=>g.id !== messageId);
      state.groups.push({id:messageId,photos,media:facts,hashes:facts.map(f=>fingerprint(f.path))});
      save(messageId);
      return {photos:current,media};
    }
    const group = reply ? target : followup && state.groups.find(g=>g.id === state.active);
    if (!group || media.length || !text || message.forward_origin || message.external_reply ||
        (reply && String(reply.chat?.id) !== owner)) {
      if (state.active) save(null);
      return target || replyImage || (followup && !media.length) ? missing : undefined;
    }
    if (!group.media.every((f,i)=>fingerprint(f.path) === group.hashes[i])) return missing;
    save(group.id);
    return {photos:{...group.photos,instruction:text,instructionId:messageId},media:group.media};
  } catch { return current || reply || followup ? missing : undefined; }
}
