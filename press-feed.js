'use strict';
const crypto = require('node:crypto');
const FEED_URL = 'https://www.press.org.tr/ajans/feed.json?il=sakarya';
const INTERVAL = 5 * 60 * 1000;
const MAX_BYTES = 5 * 1024 * 1024;

function text(value) {
  if (typeof value !== 'string') return '';
  const entities = {amp:'&',lt:'<',gt:'>',quot:'"',apos:"'",nbsp:' ',ndash:'–',mdash:'—',hellip:'…',rsquo:'’',lsquo:'‘',rdquo:'”',ldquo:'“',bull:'•'};
  return value.replace(/<!--[\s\S]*?-->/g,'').replace(/<(script|style|iframe|svg)\b[^>]*>[\s\S]*?<\/\1\s*>/gi,'')
    .replace(/<br\s*\/?>/gi,'\n').replace(/<\/(?:p|div|h[1-6]|li|blockquote|section)>/gi,'\n\n')
    .replace(/<[^>]*>/g,'')
    .replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi,(m,n)=>{
      if (n[0]==='#') {const num=n[1].toLowerCase()==='x'?parseInt(n.slice(2),16):Number(n.slice(1));return Number.isInteger(num)&&num>0&&num<=0x10ffff?String.fromCodePoint(num):'';}
      return entities[n.toLowerCase()]??m;
    }).replace(/\r/g,'').replace(/[ \t]+/g,' ').replace(/ *\n */g,'\n').replace(/\n{3,}/g,'\n\n').trim();
}
function safeUrl(value) {
  if (typeof value!=='string'||!value.trim()) return '';
  try {const u=new URL(value,FEED_URL);return u.protocol==='https:'&&!u.username&&!u.password?u.href:'';} catch {return '';}
}
function key(value) {
  return text(value).toLocaleLowerCase('tr-TR').normalize('NFD').replace(/\p{M}/gu,'').replace(/ı/g,'i').replace(/[^\p{L}\p{N}]+/gu,' ').trim();
}
function category(item, title, available) {
  const tag = (Array.isArray(item.tags)?item.tags:[]).filter(x=>typeof x==='string').join(' ');
  const k=key(tag+' '+title);
  const requested = /\b(spor|futbol|basketbol|voleybol|sakaryaspor|sampiyonluk|turnuva)\b/.test(k)?'Spor':
    /\b(finans|ekonomi|bankacilik|yatirim|ihracat|sanayi|ticaret|is dunyasi|enerji|istihdam|sirket)\b/.test(k)?'Ekonomi':
    /\b(asayis|jandarma|polis|emniyet|operasyon|gozalti|yangin|kaza)\b/.test(k)?'Asayiş':
    /\b(adapazari|akyazi|arifiye|erenler|ferizli|geyve|hendek|karapurcek|karasu|kaynarca|kocaali|pamukova|sapanca|serdivan|sogutlu|tarakli)\b/.test(k)?'İlçeler':'Gündem';
  return available.find(x=>key(x)===key(requested))||available.find(x=>key(x)==='gundem')||available[0]||'Gündem';
}
function normalize(item, menus, mode, now=Date.now()) {
  if (!item || typeof item!=='object') return null;
  const title=text(item.title).slice(0,300);
  const content=text(item.content_html||item.content_text).slice(0,100000);
  const spot=text(item.summary).slice(0,1000)||content.split('\n')[0].slice(0,300);
  const url=safeUrl(item.url||item.external_url);
  const rawId=typeof item.id==='string'?item.id.trim():url;
  if(!title||!content||!rawId)return null;
  const published=Date.parse(item.date_published);
  if (!Number.isFinite(published)||published>now+60*1000) return null;
  const photos=(Array.isArray(item._press?.images)?item._press.images:[]).map(x=>safeUrl(typeof x==='string'?x:x?.url||x?.download)).filter(Boolean);
  const image=safeUrl(item.image)||photos[0]||'';
  const org=text(item._press?.organization||item.authors?.[0]?.name||item.author?.name).slice(0,300);
  const id='pha-'+crypto.createHash('sha256').update(rawId).digest('hex').slice(0,32);
  const ts=new Date(published);
  return {id,title,spot,body:content,category:category(item,title,menus),date:new Intl.DateTimeFormat('sv-SE',{timeZone:'Europe/Istanbul',year:'numeric',month:'2-digit',day:'2-digit'}).format(ts),
    publishedAt:ts.toISOString(),status:mode==='draft'?'draft':'published',featured:false,image,
    gallery:[...new Set(photos)].filter(x=>x!==image).join('\n'),
    source:url||'https://www.press.org.tr/ajans',pressAgency:true,pressOrganization:org};
}
function mergeFeed(db,items,mode,now=Date.now()) {
  const menus=String(db.settings?.menu||'Gündem,Spor,Ekonomi,Asayiş,İlçeler').split(',').map(x=>x.trim()).filter(Boolean);
  const seen=new Set(Array.isArray(db.pressSeen)?db.pressSeen:[]);
  const ids=new Set(db.articles.map(a=>a.id));
  const titles=new Set(db.articles.map(a=>key(a.title)));
  const additions=[];
  for(const item of items.slice(0,50).map(x=>normalize(x,menus,mode,now)).filter(Boolean).sort((a,b)=>a.publishedAt.localeCompare(b.publishedAt))) {
    if(seen.has(item.id)||ids.has(item.id))continue;
    seen.add(item.id);
    if(titles.has(key(item.title)))continue;
    titles.add(key(item.title));ids.add(item.id);additions.push(item);
  }
  const changed=additions.length>0||seen.size!==(db.pressSeen||[]).length;
  return {db:changed?{...db,articles:[...db.articles,...additions],pressSeen:[...seen]}:db,added:additions.length};
}
async function fetchFeed(fetcher=fetch) {
  const response=await fetcher(FEED_URL,{headers:{Accept:'application/feed+json, application/json'},signal:AbortSignal.timeout(20000),redirect:'error'});
  if(!response.ok)throw Error('PHA HTTP '+response.status);
  if(Number(response.headers.get('content-length'))>MAX_BYTES)throw Error('PHA beslemesi çok büyük');
  const reader=response.body.getReader();const chunks=[];let size=0;
  while(true){const {done,value}=await reader.read();if(done)break;size+=value.byteLength;if(size>MAX_BYTES){await reader.cancel();throw Error('PHA beslemesi çok büyük');}chunks.push(Buffer.from(value));}
  const feed=JSON.parse(Buffer.concat(chunks).toString('utf8'));
  if(!feed||!Array.isArray(feed.items))throw Error('Geçersiz PHA JSON beslemesi');
  return feed.items;
}
module.exports={FEED_URL,INTERVAL,fetchFeed,mergeFeed,normalize,text};
