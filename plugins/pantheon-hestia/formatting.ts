import {Marked} from './marked.esm.js';

function parseRow(line:string) {
  const cells:string[] = [];
  let cell = '', padding = '';
  const leading = line.startsWith('|');
  let trailing = false;
  for (let i=leading ? 1 : 0; i<line.length; i++) {
    if (line[i] === '`') {
      const marker = /^`+/.exec(line.slice(i))![0];
      const end = line.indexOf(marker,i+marker.length);
      const next = end<0 ? i+marker.length : end+marker.length;
      cell += line.slice(i,next);
      i = next-1;
    } else if (line[i] === '\\' && i+1 < line.length) {
      if (line[i+1] !== '|') cell += '\\';
      cell += line[++i];
    } else if (line[i] === '|') {
      if (i === line.length-1) trailing = true;
      else if (!padding) {
        // Only the first internal, unescaped delimiter sets the row style.
        padding = (/\s/.test(line[i-1]) ? ' ' : '') + '|' + (/\s/.test(line[i+1]) ? ' ' : '');
      }
      cells.push(cell.trim());
      cell = '';
    } else cell += line[i];
  }
  if (cell) cells.push(cell.trim());
  return {cells,leading,trailing,padding};
}

function proseLines(lines:string[]) {
  let fence = '';
  return lines.map(line=>{
    const trimmed = line.trim();
    // A backtick fence cannot have another backtick in its info string.
    const marker = /^(`{3,}(?=[^`]*$)|~{3,})/.exec(trimmed)?.[0];
    if (fence) {
      if (marker?.startsWith(fence) && marker === trimmed) fence = '';
      return false;
    }
    if (/^( {4}| *\t)/.test(line)) return false;
    if (marker) fence = marker;
    return !marker;
  });
}

function formatTables(text:string,limit:number) {
  if (!text.includes('|')) return text;
  const lines = text.split('\n');
  const prose = proseLines(lines);
  const rows = lines.map((line,i)=>parseRow(prose[i] ? line.trim() : ''));

  function startsTable(i:number,adjacent=false) {
    const width = rows[i].cells.length;
    // Inside a table, short runs of dashes can be placeholder values.
    const alignment = adjacent ? /^:?-{3,}:?$/ : /^:?-+:?$/;
    return width >= 2 && rows[i+1]?.cells.length === width && rows[i+1].cells.every(cell=>alignment.test(cell)) &&
      rows[i+2]?.cells.length === width;
  }

  function tableEnd(start:number) {
    const first = rows[start+2]; // Header and alignment can each use different pipes and spacing.
    const framed = first.leading && first.trailing;
    let end = start+3;
    for (let i=end; rows[i]?.cells.length === first.cells.length && !startsTable(i,true); i++) {
      // A later matching row confirms intervening rows. Leave a trailing
      // change of style alone, since it may be prose with ordinary pipes.
      const row = rows[i];
      const matches = !framed && row.padding === first.padding;
      if (row.leading || row.trailing || row.cells.includes('') || matches) end = i+1;
    }
    return end;
  }

  // A single character per divider and no alignment row always fit the
  // original part. Stop expanding repeated labels as soon as they overflow.
  const compact:string[] = [];
  const formatted:string[] = [];
  let size = 0;
  function append(line:string,short=line) {
    compact.push(short);
    size += line.length + (formatted.length ? 1 : 0);
    if (size <= limit) formatted.push(line);
  }
  for (let i=0; i<lines.length;) {
    if (!startsTable(i)) {
      append(lines[i++]);
      continue;
    }
    if (compact.at(-1)?.trim()) append('');
    const headers = rows[i].cells;
    const end = tableEnd(i);
    const pairs = headers.length === 2;
    if (pairs) append(headers.join(' — '),headers.join('·'));
    else compact.push(headers.join('·'));
    i += 2;
    let first = true;
    do {
      const row = rows[i++].cells;
      const short = row.join('·');
      if (pairs) append(row.join(' — '),short);
      else if (size <= limit) {
        const fields = row.map((value,j)=>headers[j]+': '+value);
        append((first ? '' : '\n')+fields.join('\n'),short);
      } else compact.push(short);
      first = false;
    } while (i < end);
    if (lines[i]?.trim()) append('');
  }
  return (size <= limit ? formatted : compact).join('\n');
}

type Style = {type:'bold'|'italic'|'strikethrough'|'spoiler'|'blockquote'|'code'} |
  {type:'pre';language?:string} | {type:'text_link';url:string};
export type ReplyEntity = Style & {offset:number;length:number};

// Only the lexer runs. Never render HTML or fetch a link or image.
const markdown = new Marked({extensions:[{
  name:'spoiler',level:'inline',
  start:(source:string)=>source.indexOf('||'),
  tokenizer(this:{lexer:{inlineTokens:(text:string)=>Token[]}},source:string) {
    const match=/^\|\|(?=\S)(.+?)(?<![\\\s])\|\|/.exec(source);
    if (match) return {type:'spoiler',raw:match[0],tokens:this.lexer.inlineTokens(match[1])};
  },
}]});

type Token = {
  type:string;raw:string;text?:string;tokens?:Token[];items?:Token[];lang?:string;
  href?:string;autolink?:boolean;checked?:boolean;task?:boolean;ordered?:boolean;
};

function webLink(href:string) {
  if (!/^https?:\/\//i.test(href) || /[\s\\\p{Cc}]/u.test(href) || !URL.canParse(href)) return;
  const url = new URL(href);
  if (!url.username && !url.password && url.href.length <= 2048) return url.href;
}

function render(tokens:Token[]) {
  // Telegram indexes UTF-16 code units, the same units as JS String.length.
  let text = '';
  const entities:ReplyEntity[] = [];
  const active = new Set<Style['type']>();
  function span(style:Style,body:()=>void) {
    if (active.has(style.type)) return body();
    let start = text.length;
    const first = entities.length;
    active.add(style.type);
    body();
    active.delete(style.type);
    function add(end:number) {
      while (start<end && /\s/.test(text[start])) start++;
      while (end>start && /\s/.test(text[end-1])) end--;
      if (end>start) entities.push({...style,offset:start,length:end-start});
    }
    // Keep links usable when Telegram cannot represent an enclosing quote.
    // All enclosing styles must split at code boundaries to stay nested.
    const children = entities.slice(first);
    if (style.type==='blockquote' && children.some(child=>child.type==='text_link')) return;
    for (const child of children) {
      if (child.type==='code' || child.type==='pre') {
        add(child.offset);
        start = child.offset+child.length;
      }
    }
    add(text.length);
  }

  function walk(nodes:Token[],depth=0) {
    for (const node of nodes) {
      const children = ()=>walk(node.tokens??[],depth);
      const trailing = node.raw.match(/\n+$/)?.[0]??'';
      switch (node.type) {
        case 'heading': case 'strong': span({type:'bold'},children); break;
        case 'em': span({type:'italic'},children); break;
        case 'del': span({type:'strikethrough'},children); break;
        case 'spoiler': span({type:'spoiler'},children); break;
        case 'blockquote': span({type:'blockquote'},children); break;
        case 'codespan': case 'code': {
          const language=node.lang?.split(/\s/)[0];
          const style:Style=node.type==='codespan' ? {type:'code'} : {type:'pre',
            ...(language && /^[\w+#.-]{1,32}$/.test(language) && {language})};
          if (node.text && !active.has('text_link')) entities.push({...style,offset:text.length,length:node.text.length});
          text+=node.text??'';
          break;
        }
        case 'image': case 'link': {
          const url=webLink(node.href??'');
          if (node.autolink) text+=node.text;
          else if (!url) children();
          else if (!node.text) text+=url;
          else span({type:'text_link',url},children);
          break;
        }
        case 'list':
          for (const item of node.items??[]) {
            text+='  '.repeat(depth);
            if (node.ordered) text+=item.raw.trimStart().match(/^\d+[.)]/)![0]+' ';
            else if (!item.task) text+='• ';
            walk(item.tokens??[],depth+1);
            const breaks=item.raw.match(/\n+$/)?.[0]??'';
            if (breaks) text=text.replace(/\n+$/,'')+breaks;
          }
          break;
        case 'checkbox': text+=node.checked?'☑ ':'☐ '; break;
        case 'hr': text+='───'; break;
        case 'br': text+='\n'; continue;
        case 'escape': text+=node.text; break;
        case 'def': continue;
        case 'paragraph': case 'text':
          if (!node.tokens) { text+=node.raw; continue; }
          text+=node.raw.match(/^ +/)?.[0]??'';
          children();
          break;
        default: text+=node.raw; continue;
      }
      text+=trailing;
    }
  }
  walk(tokens);
  entities.sort((a,b)=>a.offset-b.offset || b.length-a.length || Number(b.type==='text_link')-Number(a.type==='text_link'));
  return {text,entities};
}

export function formatReply(source:string,limit:number) {
  const table = formatTables(source,limit);
  try {
    const tokens:Token[]=markdown.lexer(table);
    // Reference definitions are metadata, including their separating blank lines.
    while (tokens.at(-1)?.type==='def') {
      tokens.pop();
      if (tokens.at(-1)?.type==='space') tokens.pop();
    }
    const result=render(tokens);
    if (result.text.length<=limit && result.text.trim()) return result;
  } catch {
    // Malformed or excessively nested input must not abort the entire batch.
  }
  return {text:table,entities:[]};
}
