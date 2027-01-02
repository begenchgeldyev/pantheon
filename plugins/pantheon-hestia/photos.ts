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

export function wantsPhotos(text:string){
  if(/(?:^|[^\p{L}])(?:без фото|не (?:надо|нужно|показывай|присылай|отправляй|ищи|прикрепляй)|no photos?)(?!\p{L})/iu.test(text))return false;
  return /(?:^|[^\p{L}])(?:как выгляд(?:ит|ят)|фото|фотографи[ияюй]|фоток|фотк[иу]|сним(?:ок|ки|ков)|картинк[иу]|photos?|pictures?|images?)(?!\p{L})/iu.test(text);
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
