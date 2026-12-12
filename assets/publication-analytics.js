'use strict';
(()=>{
 const GA='G-DWXSRSCV0D',CLARITY='zrdktzmyiw',KEY='ep-analytics-choice-v1';
 if(location.hostname!=='publication.examoneducation.com')return;

 const PURCHASE='ep-ga-purchase-v1',START='ep-ga-start-v1',AGE=7*86400000;
 const read=k=>{try{return JSON.parse(localStorage.getItem(k)||'{}')}catch{return {}}};
 const write=(k,v)=>localStorage.setItem(k,JSON.stringify(v));
 const allowed=()=>localStorage.getItem('ep-analytics-choice-v1')==='yes';
 function started(id){try{if(!allowed()||!/^ep_[a-f0-9]{32}$/.test(id))return;const s=read(START);for(const k of Object.keys(s))if(Date.now()-s[k]>AGE)delete s[k];s[id]=Date.now();write(START,s)}catch{}}
 async function verified(id,o,mode){try{
 if(!allowed()||mode!=='production'||o?.payment_state!=='paid'||!/^ep_[a-f0-9]{32}$/.test(id))return;
 const s=read(START);if(!Number.isFinite(s[id])||Date.now()-s[id]>AGE)return;
 if(!Number.isSafeInteger(o.subtotal_paise)||o.subtotal_paise<=0||!Number.isSafeInteger(o.shipping_paise)||o.shipping_paise<0||!Array.isArray(o.lines)||!o.lines.length)return;
 const items=o.lines.map(l=>({item_id:String(l.id),item_name:String(l.title||'Book').slice(0,150),price:l.unit_paise/100,quantity:l.qty}));if(items.some(i=>!i.item_id||!Number.isFinite(i.price)||i.price<=0||!Number.isSafeInteger(i.quantity)||i.quantity<=0))return;
 const hash=await crypto.subtle.digest('SHA-256',new TextEncoder().encode('examon-purchase:'+id));const transaction_id=Array.from(new Uint8Array(hash),x=>x.toString(16).padStart(2,'0')).join('').slice(0,32);
 if(!allowed())return;const q=read(PURCHASE);if(!q[transaction_id]){q[transaction_id]={at:Date.now(),data:{transaction_id,currency:'INR',value:o.subtotal_paise/100,shipping:o.shipping_paise/100,items}};write(PURCHASE,q)}delete s[id];write(START,s);
 }catch{}}
 const sending=new Set();
 function flush(){try{if(!allowed()||!window.ExamonAnalytics?.allowed())return;const q=read(PURCHASE);for(const [id,v] of Object.entries(q))if(!v||Date.now()-v.at>AGE)delete q[id];write(PURCHASE,q);for(const [id,v] of Object.entries(q)){if(v.sent||!v.data||v.data.transaction_id!==id||sending.has(id))continue;sending.add(id);window.ExamonAnalytics.event('purchase',{...v.data,event_callback:()=>{try{const now=read(PURCHASE);if(now[id]){now[id]={at:v.at,sent:true};write(PURCHASE,now)}}catch{}},event_timeout:2000})}}catch{}}
 function clear(){try{localStorage.removeItem(PURCHASE);localStorage.removeItem(START)}catch{}}
 window.ExamonPurchaseTracking={started,verified,flush,clear};
 if(/^\/commerce\/(?:index\.html)?$/.test(location.pathname))return;
 document.addEventListener('ep-analytics-ready',flush);
 const path=location.pathname,q=new URLSearchParams(location.search);
 if(q.has('preview')||!/^\/(?:index\.html|books\/(?:[a-z0-9-]+\/(?:index\.html)?)?|(?:ssc-je-books|mechanical-engineering-books|civil-engineering-books|authors\/shivam-gupta)\/(?:index\.html)?|knowledge\/(?:[a-z0-9-]+\/)?(?:index\.html)?|resources\/[a-z0-9-]+\/(?:index\.html)?|our-story\/(?:index\.html)?|news\/examon-publication-launch\/(?:index\.html)?|cart\/(?:index\.html)?|book\.html|policies\/privacy\/(?:index\.html)?)?$/.test(path))return;
 const privacy=path.startsWith('/policies/'),cart=path.startsWith('/cart/');
 let choice='',active=false,recording=false;try{choice=localStorage.getItem(KEY)||''}catch{}
 const cleanURL=()=>location.origin+location.pathname;
 const ref=()=>{try{const u=new URL(document.referrer);return ['http:','https:'].includes(u.protocol)?u.origin+'/':''}catch{return ''}};
 const campaign={};for(const [k,t] of [['utm_source','campaign_source'],['utm_medium','campaign_medium'],['utm_campaign','campaign_name']]){const v=q.get(k);if(v&&/^[a-z0-9_-]{1,60}$/i.test(v))campaign[t]=v}
 const event=(name,fields={})=>{if(active&&choice==='yes')window.gtag('event',name,{...fields,page_location:cleanURL(),page_referrer:ref()})};
 function start(){
  if(active||privacy||choice!=='yes')return;active=true;
  window['ga-disable-'+GA]=false;window.dataLayer=window.dataLayer||[];window.gtag=window.gtag||function(){window.dataLayer.push(arguments)};
  window.gtag('consent','default',{analytics_storage:'denied',ad_storage:'denied',ad_user_data:'denied',ad_personalization:'denied'});
  window.gtag('consent','update',{analytics_storage:'granted',ad_storage:'denied',ad_user_data:'denied',ad_personalization:'denied'});
  window.gtag('js',new Date());window.gtag('config',GA,{send_page_view:false,allow_google_signals:false,allow_ad_personalization_signals:false,page_location:cleanURL(),page_referrer:ref(),...campaign});
  const g=document.createElement('script');g.async=true;g.referrerPolicy='no-referrer';g.src='https://www.googletagmanager.com/gtag/js?id='+GA;document.head.append(g);event('page_view',{page_title:document.title});
  let refSafe=true;try{const r=new URL(document.referrer);if(r.origin===location.origin&&(r.search||r.hash||/^\/(commerce|admin|info\.html|cart)/.test(r.pathname)))refSafe=false}catch{}
  if(!cart&&!location.search&&!location.hash&&refSafe&&path!=='/book.html'){
   document.documentElement.setAttribute('data-clarity-mask','true');
   window.clarity=window.clarity||function(){(window.clarity.q=window.clarity.q||[]).push(arguments)};
   window.clarity('consentv2',{analytics_Storage:'granted',ad_Storage:'denied'});
   const c=document.createElement('script');c.async=true;c.referrerPolicy='no-referrer';c.src='https://www.clarity.ms/tag/'+CLARITY;document.head.append(c);recording=true;
  }document.dispatchEvent(new Event('ep-analytics-ready'));
 }
 function save(v){const was=choice;choice=v;try{localStorage.setItem(KEY,v)}catch{}if(v==='no')clear();if(v==='yes')start();else if(was==='yes'&&active){window['ga-disable-'+GA]=true;window.gtag?.('consent','update',{analytics_storage:'denied',ad_storage:'denied',ad_user_data:'denied',ad_personalization:'denied'});if(recording)window.clarity?.('consentv2',{analytics_Storage:'denied',ad_Storage:'denied'});location.reload();return}banner.hidden=true}
 const banner=document.createElement('section');banner.setAttribute('aria-label','Analytics privacy preferences');banner.style.cssText='position:fixed;bottom:12px;left:12px;right:12px;max-width:480px;background:#fff;color:#112846;border:1px solid #d3dae2;box-shadow:0 4px 24px #0002;padding:14px;border-radius:10px;z-index:10000;font:14px/1.4 system-ui,sans-serif';
 banner.innerHTML='<strong>Help us improve our bookstore</strong><p style="margin:6px 0 10px">Optional analytics and masked session recordings help us improve browsing. You can decline and still shop. <a href="/policies/privacy/" style="text-decoration:underline;color:inherit">Privacy policy</a></p><div style="display:flex;gap:8px;flex-wrap:wrap"><button type="button" data-choice="no" style="flex:1;padding:9px;background:white;border:1px solid #112846;border-radius:5px;color:#112846">Decline</button><button type="button" data-choice="yes" style="flex:1;padding:9px;background:#112846;border:1px solid #112846;border-radius:5px;color:white">Allow analytics</button></div>';
 banner.hidden=true;document.body.append(banner);banner.querySelectorAll('button').forEach(b=>b.addEventListener('click',()=>save(b.dataset.choice)));
 const prefs=document.createElement('button');prefs.type='button';prefs.textContent='Analytics preferences';prefs.style.cssText='display:block;margin:10px auto;padding:8px 12px;color:#112846;background:#fff;border:1px solid #d3dae2;border-radius:5px;font:13px system-ui,sans-serif';prefs.addEventListener('click',()=>{banner.hidden=false;banner.querySelector('button').focus()});document.body.append(prefs);
 window.ExamonAnalytics={event,allowed:()=>active&&choice==='yes'};if(choice==='yes')start();
 document.addEventListener('click',e=>{const a=e.target.closest?.('a[href]');if(!a||!cart)return;try{const u=new URL(a.href,location.origin);if(u.origin===location.origin&&u.pathname==='/commerce/')event('begin_checkout',{currency:'INR'})}catch{}});
})();
