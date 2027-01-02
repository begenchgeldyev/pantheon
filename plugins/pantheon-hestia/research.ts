import {createHash} from 'node:crypto';
import {lstatSync,readFileSync} from 'node:fs';

const kinds={flights:'авиабилеты',concert:'билеты на концерт',hotel:'отели',series:'выход серий',
  film:'кино',food:'рестораны',travel:'путешествия',general:'информация'};
export type PublicCriteria={kind:keyof typeof kinds;subjects:string[];month?:string};
export type SearchCriteria=PublicCriteria|{query:string;kind?:Exclude<keyof typeof kinds,'film'>};
export type Source={title:string;url:string;snippet:string;untrusted:true};
export type Evidence={answer:string;sources:Source[];untrusted:true};
export type Guard={shopping?:boolean;current:()=>Promise<boolean>;signal:AbortSignal;
  sourcesFor:(rows:unknown,provenance?:'opened')=>Source[];citedAnswer:typeof citedAnswer};
export type Research={
  (query:string,guard:Guard):Promise<Evidence|null>;
  // The trusted native closure also revalidates its forum binding and profile.
  current?:()=>boolean|Promise<boolean>;
};
const challenge=/captcha|bots use duckduckgo|verify (?:that )?you(?: are|['’]re) (?:a )?human|checking your browser|unusual traffic|подтвердите, что вы не робот/i;
export const containsLink=(text:string)=>/(?:[a-z][\w+.-]*:\/|www\.|[\p{L}\d-]+\.[\p{L}]{2,}|\b(?:\d+\.){3}\d+|@|[\u0000-\u0008\u202a-\u202e])/iu.test(text.normalize('NFKC'));

function cited(row:unknown):Source|null {
  if (!row || typeof row!=='object') return null;
  const {title,url,snippet}=row as Record<string,unknown>;
  if (typeof title!=='string' || !title.trim() || typeof url!=='string' || url.length>2048 ||
      typeof snippet!=='string' || !snippet.trim() || challenge.test(title+' '+snippet) ||
      !/^https:\/\/[a-z\d.-]+(?:[/?#]|$)/i.test(url) || /[\s\\]/.test(url)) return null;
  try {
    const u=new URL(url);
    if (u.protocol!=='https:' || u.username || u.password || u.port ||
        !/^(?:[a-z0-9](?:[a-z0-9-]*[a-z0-9])?\.)+[a-z]{2,}$/.test(u.hostname) ||
        /\.(local|internal|localhost|lan|home|home\.arpa|onion|intranet)$/.test(u.hostname) ||
        /\/\/|[\\\x00-\x1f]|%(?:25|2f|5c)|[?&](?:url|next|redirect\w*|target|dest)=/i.test(decodeURIComponent(url.slice(8)))) return null;
    return {title:title.slice(0,200),url:u.href,snippet:snippet.slice(0,800),untrusted:true};
  } catch {return null;}
}

export type PublicNames=Readonly<Record<string,readonly [string,string]>>;

export function loadPublicNames():PublicNames {
  const file=new URL('./public-names.json',import.meta.url);
  const stat=lstatSync(file,{throwIfNoEntry:false});
  if(!stat)return {};
  if(!stat.isFile()||stat.size>4000000)throw Error('Unverified public names');
  const data=readFileSync(file);
  if(createHash('sha256').update(data).digest('hex')!=='1dbb35ce1efa3617484b80e732a3fc8a63b3afbde55f96593f06523732b47dc0')
    throw Error('Unverified public names');
  return JSON.parse(data.toString('utf8'));
}

// Match the longest complete spelling. Punctuation breaks phrases, and URL,
// handle and identifier components cannot become terms on their own.
export function* matchedNames(names:PublicNames,text:string){
  const words=text.normalize('NFC').toLowerCase().replaceAll('ё','е')
    .replace(/\S+/gu,token=>/[@_/\\]|:\S|\.[\p{L}\d]/u.test(token)?',':token)
    .replace(/[\p{Pd}'’]+/gu,' ').split(/[^\p{L}\p{M}\p{N} \t]+/u);
  for(const segment of words){
    const parts=segment.trim().split(/\s+/);
    for(let i=0;i<parts.length;i++){
      for(let end=Math.min(i+8,parts.length);end>i;end--){
        const alias=parts.slice(i,end).join(' ');
        if(!Object.hasOwn(names,alias))continue;
        const [key,term]=names[alias];
        yield {key,term,previous:parts[i-1]};
        i=end-1;break;
      }
    }
  }
}

export function questionTerms(base:Record<string,string>,names:PublicNames,text:string){
  const terms={...base};
  const seen=new Set(Object.values(terms).map(v=>v.toLowerCase()));
  let count=0;
  for(const {key,term} of matchedNames(names,text)){
    if(!Object.hasOwn(terms,key)&&!seen.has(term.toLowerCase())){
      terms[key]=term;seen.add(term.toLowerCase());
      if(++count===16)break;
    }
  }
  return terms;
}

// Free text is for one lookup only. Never convert it to a catalogue entry or
// a watch. These checks catch common leaks, not every possible private fact.
export function freeQuery(input:unknown,privateLabels:readonly string[]):string|null {
  if(!input||typeof input!=='object'||Object.getPrototypeOf(input)!==Object.prototype||
     Object.keys(input).some(k=>k!=='query'&&k!=='kind'))return null;
  const {kind,query}=input as Record<string,unknown>;
  if('kind' in input&&(typeof kind!=='string'||!Object.hasOwn(kinds,kind)||kind==='film'))return null;
  if(typeof query!=='string'||query.length>512||/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/u.test(query))return null;
  const text=query.normalize('NFKC').trim().replace(/ +/g,' ');
  if(text.length>512||!/\p{L}/u.test(text)||containsLink(text)||/(?:\d[ ().+-]*){10}/u.test(text)||
     /(?:код|номер) брони(?:рования)?(?!\p{L})|booking (?:reference|id)\b|(?:пароль|password|token)(?: *[:=]| +[\w-]{4,})/iu.test(text))return null;
  const words=(s:string)=>' '+s.toLowerCase().replaceAll('ё','е').replace(/[^\p{L}\p{N}]+/gu,' ')+' ';
  const tokens=words(text);
  return privateLabels.some(label=>tokens.includes(words(label)))?null:text;
}

// Structured criteria are also used by scheduled checks. Keep them catalogue-only.
export function publicQuery(criteria:PublicCriteria,publicTerms:ReadonlyMap<string,string>):string|null {
  if (!criteria || Object.getPrototypeOf(criteria)!==Object.prototype ||
      Object.keys(criteria).some(k=>!['kind','subjects','month'].includes(k)) ||
      typeof criteria.kind!=='string' || !Object.hasOwn(kinds,criteria.kind) ||
      !Array.isArray(criteria.subjects) || !criteria.subjects.length || criteria.subjects.length>6 ||
      (criteria.month!==undefined && (typeof criteria.month!=='string' || !/^20\d\d-(0[1-9]|1[0-2])$/.test(criteria.month)))) return null;
  const terms=[kinds[criteria.kind]];
  const seen=new Set<string>();
  for (const id of criteria.subjects) {
    const term=publicTerms.get(id);
    if (typeof id!=='string' || !/^[a-z][a-z0-9_-]{0,63}$/.test(id) || typeof term!=='string' || !term.trim() ||
        term.length>80 || /[:/\r\n]/.test(term) || containsLink(term)) return null;
    const normalized=term.normalize('NFKC').trim().toLowerCase();
    if(seen.has(normalized))return null;
    seen.add(normalized);
    terms.push(term);
  }
  if (criteria.month) terms.push(criteria.month);
  return terms.join(' ');
}

export function sourcesFor(rows:unknown):Source[]{
  if(!Array.isArray(rows))return [];
  const sources=new Map<string,Source>();
  for(const row of rows.slice(0,20)){
    const source=cited(row);
    if(source&&!sources.has(source.url))sources.set(source.url,source);
    if(sources.size===8)break;
  }
  return [...sources.values()];
}

export function citedAnswer(raw:unknown,sources:Source[]):Evidence|null {
  if(!raw||Object.getPrototypeOf(raw)!==Object.prototype||Object.keys(raw).length!==2)return null;
  const {answer,citations}=raw as Record<string,unknown>;
  if(typeof answer!=='string'||!answer.trim()||answer.length>800||containsLink(answer)||challenge.test(answer)||
     !Array.isArray(citations)||!citations.length||citations.length>3||new Set(citations).size!==citations.length||
     !Array.from(citations).every(i=>Number.isSafeInteger(i)&&i>=0&&i<sources.length))return null;
  return {answer:answer.trim(),sources:citations.map(i=>sources[i]),untrusted:true};
}
