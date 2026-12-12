'use strict';
const ORIGIN='https://publication.examoneducation.com';
const esc=x=>String(x??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const safeJSON=x=>JSON.stringify(x).replace(/</g,'\\u003c').replace(/\u2028/g,'\\u2028').replace(/\u2029/g,'\\u2029');
const goodSlug=s=>typeof s==='string'&&s.length<=150&&/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(s);
const safeLink=s=>{try{if(typeof s!=='string')return '';const u=new URL(s,ORIGIN);return u.protocol==='https:'&&!u.username&&!u.password?u.href:''}catch{return ''}};
function paragraphs(text){return String(text||'').split(/\n\s*\n/).map(x=>x.startsWith('## ')?'<h2>'+esc(x.slice(3))+'</h2>':'<p>'+esc(x).replace(/\n/g,'<br>')+'</p>').join('')}
function resource(p,canonical){const body=paragraphs(p.body);const links=(Array.isArray(p.links)?p.links:[]).map(l=>safeLink(l.url)?'<a href="'+esc(safeLink(l.url))+'">'+esc(l.label)+'</a>':'').join('');const schema={'@context':'https://schema.org','@type':p.kind==='Study article'?'Article':'WebPage',name:p.heading,headline:p.heading,description:p.description,url:canonical,publisher:{'@type':'Organization',name:'Examon Publication'}};return '<!doctype html><html lang="en-IN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>'+esc(p.title)+'</title><meta name="description" content="'+esc(p.description)+'"><link rel="canonical" href="'+esc(canonical)+'"><link rel="stylesheet" href="/assets/seo-collections.css?v=knowledge-1"><link rel="icon" href="/assets/examon-mark.webp"><script type="application/ld+json">'+safeJSON(schema)+'</script><script src="/assets/publication-analytics.js?v=no-entry-prompt-1" defer></script></head><body><header class="lp-header"><div class="lp-wrap"><a class="lp-brand" href="/"><img src="/assets/examon-mark.webp" alt="" width="44" height="44"><span>EXAMON<small>PUBLICATION</small></span></a><nav><a href="/books/">All books</a><a href="/knowledge/">Knowledge centre</a></nav></div></header><main class="lp-wrap"><article class="knowledge-article"><header class="lp-hero"><p class="lp-kicker">'+esc(p.kind)+'</p><h1>'+esc(p.heading)+'</h1></header><section class="knowledge-part">'+body+'</section><section class="knowledge-related"><h2>Related resources</h2><nav class="seo-collection-links">'+links+'<a href="/books/">Explore books</a></nav></section></article></main><footer class="lp-footer"><div class="lp-wrap"><strong>Examon Publication</strong><p><a href="/policies/privacy/">Privacy</a> · <a href="/knowledge/">Study resources</a></p></div></footer></body></html>'}
async function render(template,snapshot,href,sources){
 const location=new URL(href,ORIGIN);location.replace=()=>{};const app={innerHTML:'',dataset:{}};const nodes=[];const document={title:'',body:{dataset:{page:template.match(/data-page="([^"]+)"/)?.[1]||'home'}},head:{append(n){if(!nodes.includes(n))nodes.push(n)}},getElementById(id){return id==='app'?app:nodes.find(n=>n.id===id)||null},querySelector(){return null},createElement(tag){return {tag,isConnected:false}}};
 const window={EP_SERVER_RENDER:true,EPInitialSnapshot:snapshot};
 new Function('window','location','URL','URLSearchParams',sources.seed)(window,location,URL,URLSearchParams);
 new Function('window','location','URL','URLSearchParams',sources.core)(window,location,URL,URLSearchParams);
 if(!window.EP.validSnapshot(snapshot))throw Error('Invalid public snapshot');
 const run=new Function('window','document','location','localStorage','matchMedia','URL','URLSearchParams',sources.site.replace('(async()=>{','return (async()=>{'));
 await run(window,document,location,{getItem:()=>null},()=>({matches:false}),URL,URLSearchParams);
 if(!app.innerHTML||app.innerHTML.includes('Unable to load catalogue.'))throw Error('Storefront rendering failed');
 let html=template.replace(/<div id="app">[\s\S]*?<\/div>(?=<noscript>|<\/body>)/,()=>'<div id="app" data-server-rendered="1">'+app.innerHTML+'</div>');
 if(!html.includes('data-server-rendered="1"'))throw Error('Missing template slot');
 html=html.replace('</head>',()=>'<script type="application/json" id="ep-initial-snapshot">'+safeJSON(snapshot)+'</script><script>window.EPInitialSnapshot=JSON.parse(document.getElementById("ep-initial-snapshot").textContent)</script></head>');
 if(document.title)html=html.replace(/<title>[\s\S]*?<\/title>/,()=>'<title>'+esc(document.title)+'</title>');
 const desc=nodes.find(n=>n.name==='description');if(desc)html=html.replace(/<meta name="description" content="[^"]*">/,()=>'<meta name="description" content="'+esc(desc.content)+'">');
 const canonical=nodes.find(n=>n.rel==='canonical');if(canonical){if(/<link rel="canonical" href="[^"]*">/.test(html))html=html.replace(/<link rel="canonical" href="[^"]*">/,()=>'<link rel="canonical" href="'+esc(canonical.href)+'">');else html=html.replace('</head>',()=>'<link rel="canonical" href="'+esc(canonical.href)+'"></head>')}
 const ld=nodes.find(n=>n.id==='ep-book-schema');if(ld){html=html.replace(/<script[^>]*id="ep-book-schema"[^>]*>[\s\S]*?<\/script>/,'');html=html.replace('</head>',()=>'<script type="application/ld+json" id="ep-book-schema">'+safeJSON(JSON.parse(ld.textContent))+'</script></head>')}
 return html;
}
module.exports={render,resource,goodSlug,esc,safeJSON,paragraphs,safeLink};
