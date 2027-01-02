// Free names authorize a Commons lookup only. Never pass model-supplied
// destinations, generation options or whole messages to the image provider.
export const albumLimit=10;
const privateWords=/(?:^|[ ’'-])(?:пароль|логин|токен|телефон|адрес|паспорт|код|номер|квартира|мой|моя|наш|секрет|pin|token|password|secret|phone|address)(?:$|[ ’'-])/iu;

function validName(value:unknown,participants:string[]):value is string{
  if(typeof value!=='string'||value.length<2||value.length>80||value!==value.normalize('NFKC')||
    !/^\p{L}[\p{L}\p{M}0-9]*(?:[ ’'-][\p{L}\p{M}0-9]+){0,9}$/u.test(value)||
    (value.match(/\d/g)?.length??0)>4||privateWords.test(value))return false;
  const words=value.toLowerCase().split(/[ ’'-]/u);
  return !participants.some(person=>person.toLowerCase().split(/[ ’'-]/u).some(word=>words.includes(word)));
}

const photoWord=/(?:^|[^\p{L}])(?:фото|фотографи(?:я|и|ю|й|ей|ею|ям|ями|ях)|фот(?:ок|к(?:а|и|у|е|ой|ам|ами|ах))|сним(?:ок|к(?:а|и|у|ом|ов|ам|ами|ах))|картин(?:ок|к(?:а|и|у|е|ой|ам|ами|ах))|иллюстраци(?:я|и|ю|й|ей|ям|ями|ях)|photos?|pictures?|images?)(?!\p{L})/iu;

export function wantsPhotos(text:string){
  if(/(?:^|[^\p{L}])(?:не (?:надо|нужно|показывай|присылай|отправляй|ищи|прикрепляй)|no photos?)(?!\p{L})/iu.test(text)||
    text.split(/(?:^|\s)без\s+/iu).slice(1).some(part=>photoWord.test(part.split(/[,;.!?\n]/u)[0].split(/\s+/u).slice(0,2).join(' '))))return false;
  return photoWord.test(text)||/(?:^|[^\p{L}])как выгляд(?:ит|ят)(?!\p{L})/iu.test(text);
}

export function wantsAdviceWithPhotos(text:string){
  return wantsPhotos(text)&&photoWord.test(text)&&
    (/(?:^|\s)(?:вариант|рецепт|иде[ияюй]|приготов|готовить|посовет|предлож|подбер|подби|расскаж|опиши|совет|описани|инструкци|маршрут)/iu.test(text)||
     /(?:^|\s)с\s+/iu.test(text)&&!/^\s*(?:покажи|пришли|дай|скинь|отправь)?\s*(?:мне\s+)?(?:фото|сним|картин)/iu.test(text));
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
