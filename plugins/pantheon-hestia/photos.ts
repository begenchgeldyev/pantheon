// Free names authorize a Commons lookup only. Never pass model-supplied
// destinations, generation options or whole messages to the image provider.
export const albumLimit=10;
const privateWords=/(?:^|[ ’'-])(?:пароль|логин|токен|телефон|адрес|паспорт|код|номер|квартира|мой|моя|наш|секрет|архив|семьи|семейн[а-яё]*|личн[а-яё]*|папка|личное|pin|token|password|secret|phone|address)(?:$|[ ’'-])/iu;

// Configured participant labels can occur in an oblique case in a heading.
function participantWord(word:string,name:string){
  if(word===name)return true;
  if(name.length<3||!/^[а-яё]+$/u.test(name))return false;
  const stem=name.replace(/[аяйь]$/u,'');
  if(!word.startsWith(stem))return false;
  const ending=word.slice(stem.length);
  if(name.endsWith('а'))return /^(?:ы|и|е|у|ой|ою)$/u.test(ending);
  if(name.endsWith('я'))return /^(?:и|е|ю|ей|ею)$/u.test(ending);
  if(/[йь]$/u.test(name))return /^(?:я|ю|ем|е|и|ью)$/u.test(ending);
  return /^(?:а|у|ом|е)$/u.test(ending);
}

function validName(value:unknown,participants:string[]):value is string{
  if(typeof value!=='string'||value.length<2||value.length>80||value!==value.normalize('NFKC')||
    !/^\p{L}[\p{L}\p{M}0-9]*(?:[ ’'-][\p{L}\p{M}0-9]+){0,9}$/u.test(value)||
    (value.match(/\d/g)?.length??0)>4||privateWords.test(value))return false;
  const words=value.toLowerCase().split(/[ ’'-]/u);
  return !participants.some(person=>person.toLowerCase().split(/[ ’'-]/u).some(name=>words.some(word=>participantWord(word,name))));
}

// Treat photo requests as clauses. In «не нужно объяснять, пришли фото»
// the negation modifies the explanation. A refusal of photos wins everywhere.
export type PhotoRequest='none'|'blocked'|'only'|'combined';
const photoWord=/(?<!\p{L})(?:фото|фотографи(?:я|и|ю|й|ей|ею|ям|ями|ях)|фот(?:ок|к(?:а|и|у|е|ой|ам|ами|ах))|сним(?:ок|к(?:а|и|у|ом|ов|ам|ами|ах))|картин(?:ок|к(?:а|и|у|е|ой|ам|ами|ах))|иллюстраци(?:я|и|ю|й|ей|ям|ями|ях)|photos?|pictures?|images?)(?!\p{L})/giu;
const refuseBefore=/(?:^| )(?:без|не с|не (?:надо|нужн[оыа]?|хочу|добавляй|показывай|присылай|отправляй|ищи|прикрепляй|прилагай|вставляй|прикладывай|приложи|добавлять|присылать|прикреплять)|не стоит|не хочу видеть|никаких|no|without|don't send)(?: (?:мне|нам|больше|никаких|этих|пожалуйста|добавлять|показывать|присылать|отправлять|прикреплять|искать|с)){0,3}$/u;
const refuseAfter=/^(?:(?:мне|нам|больше|пожалуйста|пока|совсем|уже|сейчас) )*не (?:нужн[ыоа]?|надо|хочу|присылай|добавляй|показывай|отправляй|ищи|прикрепляй|прикладывай)(?: |$)/u;
const direct=/(?:^| )(?:покажи|пришли|дай|скинь|отправь|добавь|прикрепи|приложи|вставь|найди|поищи|хочу|можно|покажешь|пришлёшь|пришлешь|нужны|нужно|нужна|нужен|show|send|add|attach|find)(?: (?:мне|нам|ещё|еще|тоже|сразу|заодно|по|их|эти|несколько|пару|одн[оу]|дв[ае]|три|четыре|пять|\d+|пожалуйста|настоящие|реальные|красивые|посмотреть|увидеть)){0,4}$/u;
const existingPhotos=/(?:^| )(?:хран\p{L}*|сохран\p{L}*|архив\p{L}*|загруз\p{L}*|обработ\p{L}*|удал\p{L}*|сортир\p{L}*|делать|поступать|управля\p{L}*|работать|помощь|проблем\p{L}*|семейн\p{L}*|личн\p{L}*|мои|наши|моих|наших|моими|нашими)(?: \p{L}+){0,3}$/u;
const additional=/(?:^| )(?:вариант\p{L}*|рецепт\p{L}*|совет\p{L}*|описани\p{L}*|инструкци\p{L}*|маршрут\p{L}*|меню|расскажи|напиши|опиши|объясни|посоветуй|предложи)(?: |$)/u;

// Normalize the order of «заново», «ещё раз» and the action, but match
// the whole request. Editing, storing or declining photos is not a retry.
export function photoRetry(text:string){
  const words=text.toLowerCase().replace(photoWord,'фото').replace(/[,!?.…\s]+/gu,' ').trim();
  if(!/(?:^| )(?:попробуй|попробовать|повтори|повторить|заново|снова|повторно|ещ[её] раз)(?: |$)/u.test(words))return false;
  const request=words.replace(/(?:^| )(?:пожалуйста|заново|снова|повторно|ещ[её] раз)(?= |$)/gu,'').trim();
  return /^(?:а )?(?:(?:можешь|можно) )?(?:(?:попробуй|попробовать|повтори|повторить|давай) )?(?:(?:отправку|поиск|прикрепи|прикрепить|приложи|приложить|отправь|отправить|пришли|прислать|скинь|скинуть|покажи|показать|найди|найти|дай|дать) )?(?:(?:нам|мне) )?(?:с )?фото(?: (?:этих )?(?:блюд|мест|пляжей|отелей|ужина))?$/u.test(request);
}

export function photoRequest(text:string):PhotoRequest{
  if(photoRetry(text))return 'only';
  const value=text.toLowerCase().replace(/\s+/gu,' ').trim();
  const plain=(s:string)=>s.replace(/[^\p{L}\d']+/gu,' ').trim();
  if(/(?:^|[ ,])(?:только текст(?:ом)?|текстом без иллюстраций|text only)(?:$|[ ,.!?])/u.test(value))return 'blocked';
  let result:PhotoRequest='none';
  for(const match of value.matchAll(photoWord)){
    const before=plain(value.slice(0,match.index));
    const after=plain(value.slice(match.index+match[0].length));
    if(refuseBefore.test(before)||refuseAfter.test(after))return 'blocked';
    if(result==='none')result='blocked';
    // Mentioning existing images (e.g. organizing a family archive) is not
    // consent to search for the headings of the answer.
    if((!direct.test(before)&&existingPhotos.test(before))||/^(?:занима\p{L}*|хранятся|пропали|исчезли|не |на телефоне|в телефоне|из галереи)/u.test(after))continue;
    const accompanying=/(?:^| )(?:с|со|и|плюс|with|and)(?: (?:их|красивыми|настоящими|реальными))?$/u.test(before);
    if(before&&!accompanying&&!direct.test(before))continue;
    if(accompanying&&!additional.test(before)&&
       !/(?:^| )(?:дай|покажи|пришли|хочу|подбери|приготов\p{L}*|идеи|блюда|ужин|обед|завтрак|пляжи|места|отели|виллы|покажите|сделай|show|give|send)(?: |$)/u.test(before)&&
       !/^(?:с|со|и|плюс|with|and)$/u.test(before))continue;
    const extra=before.replace(/^(?:а |пожалуйста )/u,'').replace(direct,'').trim();
    if(accompanying||extra||additional.test(after))result='combined';
    else if(result!=='combined')result='only';
  }
  // The gateway independently validates explicit requests to draw. They
  // never authorize a public lookup by free name.
  if(/^(?:(?:пожалуйста|please)[, ]+)?(?:сгенерируй|нарисуй|создай (?:картинку|изображение|иллюстрацию)|generate|draw)(?:[ ,!:.]|$)/u.test(value))return 'none';
  if(result==='none'&&/(?:^| )как выгляд(?:ит|ят)(?!\p{L})/u.test(value))return 'only';
  return result;
}

export function wantsPhotos(text:string){
  const intent=photoRequest(text);
  return intent==='only'||intent==='combined';
}

// Only numbered headings from this answer can supply a missing album.
// Never forward recipe steps, participants or text from other turns.
export function optionNames(text:string){
  const names:string[]=[];
  for(const line of text.split('\n')){
    const heading=line.match(/^[^\p{L}\p{N}*]*(?:\*\*(\d+)[.)]\s+([^*]+)\*\*|(\d+)[.)]\s+\*\*([^*]+)\*\*)/u);
    if(!heading)continue;
    if(Number(heading[1]??heading[3])!==names.length+1||names.length===albumLimit)return;
    names.push((heading[2]??heading[4]).trim().replace(/[.:]$/u,''));
  }
  if(names.length)return names;
}

export function namedPhotos(args:Record<string,unknown>,participants:string[]=[]){
  const {names}=args;
  if(Object.keys(args).length!==1||!Array.isArray(names)||!names.length||names.length>albumLimit)return;
  const seen=new Set<string>();
  const requests=[];
  for(const name of names){
    if(!validName(name,participants)||seen.has(name.toLowerCase()))return;
    seen.add(name.toLowerCase());
    requests.push({label:name,name,count:1,generate:false});
  }
  return requests;
}

// When the model skips the tool, only recover marked place labels from
// the last answer. Prose, links and arbitrary bold headings stay local.
const place=/(?:^| )(?:beach|villa|hotel|bay|park|fort|temple|pagoda|museum|island|lake|falls|palace|castle|пляж|отель|вилла|бухта|парк|форт|храм|пагода|музей|остров|озеро|водопад|дворец|замок)(?: |$)/iu;
export function previousPlaces(text:string,participants:string[]=[]){
  const places=new Map<string,string>();
  for(const match of text.matchAll(/\*\*([^*\r\n]{2,120})\*\*|\[([^\]\r\n]{2,120})\]\(https?:\/\//gu)){
    const name=(match[1]??match[2]).split(/,| — /u,1)[0].trim();
    if(place.test(name)&&name.includes(' ')&&validName(name,participants))places.set(name.toLowerCase(),name);
    if(places.size>albumLimit)return;
  }
  if(places.size)return [...places.values()];
}

// Commons full-text search can be unavailable even while file and category
// metadata are accessible. Label a broader example with what it actually shows.
const examples=[
  {match:/(?:картошк|картофел|potato).*(?:по-деревенски|дольк|wedges)/iu,
    name:'Картофель дольками',file:'Grilled potatoes.jpg',
    filling:/куриц|курочк|chicken/iu,filled:{name:'Курица с картофелем',file:'Flickr - cyclonebill - Kylling, kartofler, forårsløg og squash.jpg'}},
  {match:/картофельн\p{L}* лодочк|фаршированн\p{L}* картофел|(?:stuffed|twice[- ]baked) potatoes|potato boats/iu,
    name:'Фаршированный картофель',file:'Stuffed potatoes.jpg'},
  {match:/драник|draniki|potato pancakes/iu,name:'Драники',file:'Potato pancakes.jpg',
    filling:/куриц|курочк|мяс|фарш|chicken|meat/iu,filled:{name:'Драники с мясной начинкой',file:'Potato pancakes with meat filling-1.jpg'}},
];

export function commonsAlternative(label:string){
  const dish=examples.find(row=>row.match.test(label));
  const example=dish?.filling?.test(label)&&!/(?:без |without )/iu.test(label)?dish.filled:dish;
  const category=label[0].toUpperCase()+label.slice(1);
  // Only replace the search parameters. The native image loader still owns
  // the URL, redirect policy, cancellation, byte limits and JPEG validation.
  function request(url:string,init:RequestInit,send=fetch){
    const target=new URL(url);
    if(target.origin==='https://commons.wikimedia.org'&&target.pathname==='/w/api.php'&&target.searchParams.get('generator')==='search'){
      const params=target.searchParams;
      for(const key of ['generator','gsrnamespace','gsrsearch','gsrlimit'])params.delete(key);
      if(example)params.set('titles','File:'+example.file);
      else{
        params.set('generator','categorymembers');
        params.set('gcmtitle','Category:'+category);
        params.set('gcmtype','file');
        params.set('gcmlimit','12');
      }
      return send(target.href,init);
    }
    return send(url,init);
  }
  return {request,name:example?.name??label};
}
