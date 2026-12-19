import { randomBytes } from 'node:crypto';
import { closeSync, constants, fstatSync, fsyncSync, lstatSync, openSync, readFileSync, renameSync, unlinkSync, writeFileSync } from 'node:fs';
import { dirname, isAbsolute, join } from 'node:path';
import { execFile } from 'node:child_process';
import { homedir } from 'node:os';
import { promisify } from 'node:util';

const agents = { zeus:'Зевс', main:'Гермес', seneca:'Сенека' };
type Agent = keyof typeof agents;
const all = Object.keys(agents) as Agent[];
type Profile = { connectionId:string; generation:string; provider:string; route:string; model:string; effort:string };
type Model = Pick<Profile,'provider'|'route'|'model'> & { efforts:string[]; tools:boolean; images:boolean };
type Connection = { id:string; generation:string; name:string; models:Model[]; quotaName?:string };
type Button = { text:string; callback_data:string };
export type Prompt = (text:string,buttons:Button[])=>Promise<string>;
type TelegramMessage = { chat?:{type:string;id:number}; from?:{id:number;is_bot?:boolean}; message_id:number;
  text?:string; voice?:unknown; [k:string]:unknown };
type RegistryCheck = (state:State)=>boolean;
export type Origin = { message:TelegramMessage; transcript?:string; send:Prompt; account:string; session:string; effective:RegistryCheck };

export function originalCommand(m:TelegramMessage,owner:string,transcript?:string) {
  if(m.chat?.type!=='private'||String(m.chat.id)!==owner||String(m.from?.id)!==owner||m.from?.is_bot||
    !Number.isSafeInteger(m.message_id)||['forward_origin','forward_date','sender_chat','via_bot','edit_date','quote',
      'reply_to_message','external_reply','photo','document','audio','video','media_group_id','caption','business_connection_id',
      'message_thread_id','is_automatic_forward'].some(key=>m[key]!==undefined))return;
  if(m.voice)return !m.text && transcript?.trim()?transcript:undefined;
  return m.text;
}
type Decision = { id:string; generation:string; prompt:string; expires:number; scope:string };
type State = { version:1; revision:number; profiles:Record<Agent,Profile>; blocked?:boolean; switching?:boolean;
  labels?:Record<string,string>;
  removing?:Pick<Profile,'connectionId'|'generation'>;
  tracking:Record<string,'tracked'|'hidden'|'stopped'|'ignored'>; pending:Record<string,Decision>; seen:string[] };
type Adapter = (op:'verify'|'remove', subject:Partial<Profile>)=>Promise<boolean>;
const token = () => randomBytes(16).toString('hex');
const initial = ['GPT Team','GPT Personal','Kimi Pro'];
const unknown = 'Уточни подключение, модель и уровень усилий. Проверь «Подписки» и «Модели».';
const failed = 'Переключить не удалось. Сохранены предыдущие настройки.';
const unavailable = 'Управление временно недоступно. Проверь «Модели» и «Подписки» перед повтором.';
const stale = 'Кнопка устарела. Авторизация не удалена этой командой.';
const usage = (s:State,id:string) => all.filter(k=>s.profiles[k].connectionId===id);
const equal = (a:string,b:string) => a.toLowerCase()===b.toLowerCase();
const identifier = (s:string) => /^[a-zA-Z0-9][a-zA-Z0-9_.-]{0,80}$/.test(s) && !Object.hasOwn(Object.prototype,s);

function readPrivate(file:string) {
  const fd=openSync(file,constants.O_RDONLY|constants.O_NOFOLLOW|constants.O_NONBLOCK);
  try {
    const stat=fstatSync(fd);
    if (!stat.isFile() || stat.nlink!==1 || stat.mode&0o077 || stat.uid!==process.getuid?.() || stat.size>65536) throw Error();
    return JSON.parse(readFileSync(fd,'utf8'));
  } finally { closeSync(fd); }
}

function publish(file:string,s:State) {
  const data=JSON.stringify(s);
  if(Buffer.byteLength(data)>65536) throw Error();
  const tmp=file+'.'+token();
  const fd=openSync(tmp,'wx',0o600);
  try { writeFileSync(fd,data); fsyncSync(fd); } finally { closeSync(fd); }
  renameSync(tmp,file);
  const dir=openSync(dirname(file),'r');
  try { fsyncSync(dir); } finally { closeSync(dir); }
}

function validate(rows:Connection[]) {
  const ids=new Set(), aliases=new Set();
  for (const row of rows) {
    if (!identifier(row.id) || !identifier(row.generation) || ids.has(row.id) || !/^[\p{L}\d ._+-]{1,48}$/u.test(row.name)) throw Error();
    ids.add(row.id);
    for (const m of row.models) {
      if (!identifier(m.provider) || !identifier(m.model) || !/^pantheon-[a-z0-9.-]{1,90}$/.test(m.route) || aliases.has(m.route)) throw Error();
      aliases.add(m.route);
    }
  }
  return rows;
}

function report(s:State,rows:Connection[],raw:string) {
  const blocks=new Map<string,string[]>(), resets=new Map<string,string>();
  let name='';
  for (const line of raw.split(/\r?\n/)) {
    const header=line.match(/^\*\*(.+)\*\*$/)?.[1];
    if (header) { name=header; blocks.set(name,[]); continue; }
    const reset=line.match(/^(.{1,72}) — (\d{1,5})$/);
    if (name==='Сбросы' && reset) resets.set(reset[1],reset[2]);
    else if (/^[\p{L}\d ._·()+/-]{1,72} — осталось (?:100|\d{1,2})%(?: · сброс (?:в \d\d:\d\d|[а-я]{2} \d{1,2} [а-я]{3,10}))?$/u.test(line)) blocks.get(name)?.push(line);
  }
  const time=new Intl.DateTimeFormat('ru-RU',{hour:'2-digit',minute:'2-digit',timeZone:'Asia/Tomsk'}).format();
  const lines=[`Лимиты · ${time} Томск`], counts:string[]=[];
  for (const r of rows.filter(r=>s.tracking[r.id]==='tracked')) {
    const key=r.quotaName??r.name;
    const unique=rows.filter(x=>(x.quotaName??x.name)===key).length===1;
    const quotas=unique && blocks.get(key);
    lines.push(`${r.name}${usage(s,r.id).length?' · активна':''}`, ...((quotas && quotas.length)?quotas:['Недоступно']));
    if (unique && resets.has(key)) counts.push(`${r.name} — ${resets.get(key)}`);
  }
  if(counts.length) lines.push('Сбросы',...counts);
  return lines;
}

function parse(text:string) {
  const cmd=text.trim().toLowerCase().replace(/[.!?]+$/,'').replace(/\s+/g,' ');
  if (/^(лимиты|лимиьы|лимиы|kbvbns|\/limits|покажи лимиты)$/.test(cmd)) return {op:'limits',arg:''};
  if (/^(подписки|\/subscriptions|покажи подписки)$/.test(cmd)) return {op:'subscriptions',arg:''};
  if (/^(модели|\/models|покажи модели)$/.test(cmd)) return {op:'models',arg:''};
  for (const [op,re] of [
    ['catalog',/^(?:какие модели доступны в|модели в) (.+)$/],
    ['buy',/^(?:я )?купил (.+)$/], ['ignore',/^игнорируй (.+)$/],
    ['hide',/^(?:скрой|убери) (.+?) из лимитов$/],
    ['track',/^(?:верни|отслеживай|добавь в лимиты) (.+)$/],
    ['stop',/^(?:я больше не пользуюсь|отключи подписку|удали подключение) (.+)$/],
    ['switch',/^(?:используй|переведи всех на|поставь всем|зевс,? поставь себе|пусть (?:сенека|гермес|зевс) работает через|переведи (?:сенеку|гермеса|зевса) на) (.+)$/],
  ] as const) {
    const match=cmd.match(re);
    if(match) return {op,arg:match[1],cmd};
  }
}

function named(rows:Connection[],arg:string) {
  return rows.filter(r=>equal(r.name,arg) || equal(r.id,arg) || (arg==='kimi' && r.name==='Kimi Pro'));
}

export class Controls {
  constructor(private file:string, private inventory:()=>Connection[], private adapter:Adapter, private scope='fixture') {}

  private async locked(owner:()=>boolean,fn:(s:State,rows:Connection[])=>Promise<string>) {
    const lock=this.file+'.lock';
    let fd;
    try {
      const dir=lstatSync(dirname(this.file));
      if (!owner() || !isAbsolute(this.file) || !dir.isDirectory() || dir.mode&0o077 || dir.uid!==process.getuid?.()) return unavailable;
      fd=openSync(lock,'wx',0o600);
      const s:State=readPrivate(this.file);
      if (s.version!==1 || !Number.isSafeInteger(s.revision) || s.revision<1 || s.switching || s.removing || !all.every(k=>s.profiles[k]?.connectionId)) return unavailable;
      const rows=validate(this.inventory());
      s.tracking??=Object.fromEntries(rows.filter(r=>initial.includes(r.name)).map(r=>[r.id,'tracked']));
      s.labels??={};
      for (const row of rows) s.labels[row.id]=row.name;
      s.seen??=[]; s.pending??={};
      for (const [key,value] of Object.entries(s.pending)) if(value.expires<=Date.now())delete s.pending[key];
      return await fn(s,rows);
    } catch {return unavailable;}
    finally {if(fd!==undefined){closeSync(fd);unlinkSync(lock);}}
  }

  async command(text:string,id:string,owner:()=>boolean,send:Prompt,limits:()=>Promise<string>,effective?:RegistryCheck) {
    const intent=parse(text);
    if (!intent) return;
    return this.locked(owner,async(s,rows)=>{
      const {op,arg}=intent;
      if(s.blocked && !['subscriptions','limits','catalog'].includes(op))return unavailable;
      const key=this.scope+':'+id;
      if(s.seen.includes(key)) return '';
      s.seen=[...s.seen.slice(-127),key];
      publish(this.file,s);
      const label=(p:Profile)=>rows.find(r=>r.id===p.connectionId && r.generation===p.generation)?.name??'подключение недоступно';
      if(op==='models') return all.map(k=>{
        const p=s.profiles[k];return `${agents[k]}: ${label(p)} · ${p.model} · ${p.effort}`;
      }).join('\n');
      if(op==='subscriptions'||op==='limits') {
        const lines=op==='limits'?report(s,rows,await limits().catch(()=>'')):rows.map(r=>{
          const used=usage(s,r.id).map(k=>agents[k]).join(', ');
          return `${r.name} (${r.id}) · ${s.tracking[r.id]==='tracked'?'в лимитах':'скрыта'} · ${used||'не используется'}`;
        });
        for(const [id,tracking] of Object.entries(s.tracking)) if(tracking==='tracked' && !rows.some(r=>r.id===id))
          lines.push(`${s.labels?.[id]??id} · подключение недоступно`);
        for(const r of rows) if(!s.tracking[r.id]) lines.push(`Новое подключение: «Отслеживай ${r.name}» или «Игнорируй ${r.name}».`);
        return lines.join('\n').slice(0,3800)||'Нет подключений.';
      }
      if(op==='switch') return this.switch(s,rows,arg,intent.cmd!,owner,effective);
      const matches=named(rows,arg);
      if(!matches.length && ['buy','track'].includes(op))return 'Нет подключения. Нужна серверная интеграция и авторизация у провайдера. Не отправляй ключ в чат.';
      if(matches.length!==1)return unknown;
      const row=matches[0];
      if(op==='catalog') return row.models.map(m=>`${m.model}: ${m.tools && m.images && m.efforts.length ? 'проверена · '+m.efforts.join(', '):'в каталоге, не проверена'}`).join('\n')||'Каталог недоступен.';
      if(op==='buy')return `Подключение есть. Скажи «Отслеживай ${row.name}».`;
      if(op==='stop' && usage(s,row.id).length) return 'Сначала выбери замену для: '+usage(s,row.id).map(k=>agents[k]).join(', ')+'.';
      for(const [key,d] of Object.entries(s.pending)) if(d.id===row.id)delete s.pending[key];
      if(op==='track') s.tracking[row.id]='tracked';
      else if(op==='stop') s.tracking[row.id]='stopped';
      else if(s.tracking[row.id]!=='stopped') s.tracking[row.id]=op==='ignore'?'ignored':'hidden';
      publish(this.file,s);
      if(op!=='stop')return `${row.name}: ${op==='track'?'в лимитах':'скрыта из лимитов'}.`;
      const nonce=token();
      if(!owner())return unavailable;
      const prompt=await send(`${row.name} (${row.id}) отключена в Pantheon. Удалить авторизацию с общего сервера? Это может нарушить работу других приложений. Аккаунт у провайдера и оплата останутся.`,[
        {text:'Удалить полностью',callback_data:`ph:delete:${nonce}`},
        {text:'Оставить подключение',callback_data:`ph:keep:${nonce}`},
      ]);
      if(!/^\d+$/.test(prompt)||!owner()) return unavailable;
      s.pending[nonce]={id:row.id,generation:row.generation,prompt,expires:Date.now()+300000,scope:this.scope};
      publish(this.file,s);
      return '';
    });
  }

  private async switch(s:State,rows:Connection[],arg:string,cmd:string,owner:()=>boolean,effective?:RegistryCheck) {
    const targets:Agent[]=/^(переведи сенеку|пусть сенека)/.test(cmd)?['seneca']:
      /^(переведи гермеса|пусть гермес)/.test(cmd)?['main']:/^(зевс|переведи зевса|пусть зевс)/.test(cmd)?['zeus']:all;
    const effort=arg.match(/(?:^| )(high|medium|low)$/)?.[1];
    const choice=arg.replace(/(?:^| )(high|medium|low)$/,'').replace(/^astra 6\.3$/,'gpt-6.3-astra');
    const matches=named(rows,choice);
    if(matches.length>1)return unknown;
    const next=structuredClone(s);
    for(const k of targets) {
      const old=s.profiles[k];
      const row=matches[0]??rows.find(r=>r.id===old.connectionId && r.generation===old.generation);
      if(!row || s.tracking[row.id]==='stopped')return unknown;
      const model=matches.length?'':choice||old.model;
      const level=effort??old.effort;
      const options=row.models.filter(m=>(!model||equal(m.model,model)) && m.tools && m.images && m.efforts.includes(level));
      if(options.length!==1)return unknown;
      const m=options[0];
      next.profiles[k]={connectionId:row.id,generation:row.generation,provider:m.provider,model:m.model,route:m.route,effort:level};
    }
    const verify=async()=>{
      for(const k of targets) if(!owner() || !await this.adapter('verify',next.profiles[k]))return false;
      const current=validate(this.inventory());
      return owner() && effective?.(next)===true && targets.every(k=>{
        const p=next.profiles[k];
        return current.some(r=>r.id===p.connectionId && r.generation===p.generation && r.models.some(m=>
          m.model===p.model && m.route===p.route && m.provider===p.provider && m.images && m.tools && m.efforts.includes(p.effort)));
      });
    };
    if(!await verify().catch(()=>false))return failed;
    next.revision++;
    next.switching=true;
    publish(this.file,next);
    try {
      if(await verify() && JSON.stringify(readPrivate(this.file))===JSON.stringify(next)) {
        delete next.switching;
        publish(this.file,next);
        if(JSON.stringify(readPrivate(this.file))!==JSON.stringify(next))throw Error();
        return targets.map(k=>`${agents[k]}: ${rows.find(r=>r.id===next.profiles[k].connectionId)!.name} · ${next.profiles[k].model} · ${next.profiles[k].effort}`).join('\n');
      }
    } catch { /* restore the whole prior revision */ }
    s.revision=next.revision+1;
    publish(this.file,s);
    return failed;
  }

  async click(data:string,prompt:string,owner:()=>boolean) {
    return this.locked(owner,async(s,rows)=>{
      const match=data.match(/^ph:(delete|keep):([a-f0-9]{32})$/);
      const d=match && s.pending[match[2]];
      if(!match || !d || d.scope!==this.scope || d.prompt!==prompt)return stale;
      delete s.pending[match[2]];
      publish(this.file,s);
      if(match[1]==='keep')return 'Подключение сохранено.';
      if(s.blocked || !owner() || d.expires<=Date.now() || usage(s,d.id).length || s.tracking[d.id]!=='stopped' ||
         !rows.some(r=>r.id===d.id && r.generation===d.generation))return stale;
      s.removing={connectionId:d.id,generation:d.generation};
      publish(this.file,s);
      let ok=false;
      try { if(owner())ok=await this.adapter('remove',s.removing); }
      catch { /* reconcile below, never retry */ }
      finally { delete s.removing;publish(this.file,s); }
      try {
        const remaining=validate(this.inventory()).find(r=>r.id===d.id);
        if(!remaining && ok)return 'Серверная авторизация удалена. Для возврата нужно подключиться заново.';
        if(remaining && remaining.generation!==d.generation)return 'Подключение изменилось. Удаление прежней авторизации не подтверждено.';
      } catch { /* no retry on timeout */ }
      return 'Удаление не подтверждено. Проверь «Подписки». Повторной попытки не было.';
    });
  }
}

export function installedControls(scope:string) {
  const file=process.env.PANTHEON_PROFILE_FILE;
  if (!file) return;
  async function invoke(op:string,subject:Partial<Profile>) {
    const {stdout}=await promisify(execFile)(join(homedir(),'bin','pantheon-connection'),[op,JSON.stringify(subject)],
      {timeout:5000,killSignal:'SIGKILL',maxBuffer:4096,encoding:'utf8'});
    return stdout.trim()==='ok';
  }
  return new Controls(file,()=>readPrivate(join(dirname(file),'connections.json')),async(op,subject)=>{
    const ok=await invoke(op,subject).catch(()=>false);
    if(!ok && op==='remove')await invoke('inventory',{}).catch(()=>false);
    return ok;
  },scope);
}
