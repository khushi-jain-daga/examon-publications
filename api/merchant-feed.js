'use strict';
const S=require('../lib/shop.cjs'),SEO=require('../lib/seo-discovery.cjs');
const ORIGIN='https://publication.examoneducation.com';
const routes=new Set(['ssc-je-2027-mechanical','ssc-je-2027-civil','mechanical-handwritten-notes']);
const xml=v=>String(v??'').replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g,'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&apos;'}[c]));
const tag=(k,v)=>'<'+k+'>'+xml(v)+'</'+k+'>';
const isbn13=v=>{let s=String(v||'').replace(/[\s-]/g,'').toUpperCase();if(/^\d{9}[\dX]$/.test(s)){if([...s].reduce((a,c,i)=>a+(c==='X'?10:Number(c))*(10-i),0)%11)return '';s='978'+s.slice(0,9);s+=(10-[...s].reduce((a,c,i)=>a+Number(c)*(i%2?3:1),0)%10)%10;}return /^97[89]\d{10}$/.test(s)&&[...s].reduce((a,c,i)=>a+Number(c)*(i%2?3:1),0)%10===0?s:'';};
const absoluteImage=v=>{try{const u=new URL(v,ORIGIN);return u.protocol==='https:'&&u.origin===ORIGIN&&!u.username&&!u.password?u.href:''}catch{return ''}};
function feed(catalogue,books){
 if(!catalogue.enabled||catalogue.sandbox||catalogue.mode!=='production')throw Error('Direct production checkout unavailable');
 const byId=new Map(books.filter(b=>b.status==='published'&&b.retailerOnly!==true).map(b=>[String(b.id),b]));
 const items=[];
 for(const p of catalogue.products||[]){
  const b=byId.get(String(p.id));
  if(!b||String(p.id)==='3'||b.slug==='mechanical-handwritten-notes'||p.available!==true||!Number.isSafeInteger(p.price_paise)||p.price_paise<=0||!b.slug||!b.description)continue;
  const image=absoluteImage(p.cover||b.galleryFront||b.cover);if(!image)continue;
  const link=ORIGIN+(routes.has(b.slug)?'/books/'+b.slug+'/':'/book.html?slug='+encodeURIComponent(b.slug));
  const gtin=isbn13(b.isbn||b.isbn10);
  items.push('<item>'+tag('g:id',String(p.id))+tag('g:title',[p.title,p.subtitle].filter(Boolean).join(' – ').slice(0,150))+tag('g:description',String(b.description).slice(0,5000))+tag('g:link',link)+tag('g:image_link',image)+tag('g:condition','new')+tag('g:availability','in_stock')+tag('g:price',(p.price_paise/100).toFixed(2)+' INR')+tag('g:brand',b.publisher||'Examon Publication')+(gtin?tag('g:gtin',gtin):'')+tag('g:product_type','Books > Engineering Exam Preparation > '+(b.branch||'Engineering'))+'</item>');
 }
 return '<?xml version="1.0" encoding="UTF-8"?>\n<rss version="2.0" xmlns:g="http://base.google.com/ns/1.0"><channel>'+tag('title','Examon Publication')+tag('link',ORIGIN+'/')+tag('description','Direct-sale engineering exam preparation books')+items.join('\n')+'</channel></rss>\n';
}
module.exports=async(req,res)=>{
 const format=new URL(req.url,'https://local.invalid').searchParams.get('format');
 if(format==='indexnow')return S.guard(async(req,res)=>{
 if(req.method!=='POST')S.fail(405,'Method not allowed');if(req.headers.origin!==S.baseSite())S.fail(403,'Origin not allowed');await S.staff(req);const b=await S.json(req);if(!Array.isArray(b?.paths)||b.paths.length>1000||b.paths.some(p=>typeof p!=='string'||p.length>250))S.fail(400,'Invalid paths');return S.reply(res,200,await SEO.submit(b.paths));
 })(req,res);
 if(format==='sitemap'){res.setHeader('Content-Type','application/xml; charset=utf-8');res.setHeader('Cache-Control','no-store');if(!['GET','HEAD'].includes(req.method)){res.statusCode=405;return res.end()}try{const r=await S.rest('ep_publication_live','?id=eq.1&select=payload');const body=SEO.sitemap(r?.[0]?.payload);res.statusCode=200;return res.end(req.method==='HEAD'?undefined:body)}catch{res.statusCode=503;return res.end(req.method==='HEAD'?undefined:'<?xml version="1.0"?><error>Sitemap temporarily unavailable</error>')}}

 res.setHeader('Content-Type','application/xml; charset=utf-8');
 res.setHeader('Cache-Control','no-store');
 res.setHeader('X-Robots-Tag','noindex');
 if(!['GET','HEAD'].includes(req.method)){res.statusCode=405;res.setHeader('Allow','GET, HEAD');return res.end();}
 try{
  const [catalogue,live]=await Promise.all([S.catalogue(),S.rest('ep_publication_live','?id=eq.1&select=payload')]);
  if(!Array.isArray(live?.[0]?.payload?.books))throw Error('Catalogue unavailable');
  const body=feed(catalogue,live[0].payload.books);
  res.statusCode=200;return res.end(req.method==='HEAD'?undefined:body);
 }catch(e){res.statusCode=503;return res.end(req.method==='HEAD'?undefined:'<?xml version="1.0" encoding="UTF-8"?><error>Product feed temporarily unavailable</error>');}
};
