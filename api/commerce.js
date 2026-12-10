'use strict';
const S=require('../lib/shop.cjs');
module.exports=S.guard(async(req,res)=>{
 const q=new URL(req.url,'https://local.invalid').searchParams, action=q.get('action')||'catalogue';
 if(req.method==='GET'&&action==='catalogue'){
  const settings=(await S.rest('ep_shop_settings','?id=eq.1&select=enabled'))[0];
  const products=await S.rest('ep_shop_products','?enabled=eq.true&select=id,title,price_paise,mrp_paise,stock,grams&order=title');
  if(!settings)S.fail(503,'Order database settings have not been initialized');
  const live=await S.rest('ep_publication_live','?id=eq.1&select=payload');const books=new Map((live[0]?.payload?.books||[]).filter(b=>b.status==='published').map(b=>[b.id,b]));
  return S.reply(res,200,{enabled:settings.enabled===true&&S.env.CASHFREE_ENV?.toLowerCase()==='sandbox',sandbox:true,products:products.filter(p=>books.has(p.id)).map(({stock,...p})=>({...p,available:stock>0,cover:books.get(p.id).galleryFront||books.get(p.id).cover||'',subtitle:books.get(p.id).subtitle||''}))});
 }
 if(req.method!=='POST')S.fail(405,'Method not allowed');
 const origin=req.headers.origin;if(origin&&origin!==S.baseSite())S.fail(403,'Origin not allowed');
 const p=await S.json(req);if(!p||typeof p!=='object'||Array.isArray(p))S.fail(400,'Invalid request');
 if(action==='quote')return S.reply(res,200,await S.quote(p));
 if(action==='create')return S.reply(res,200,await S.create(p));
 if(action==='status'){let o=await S.owned(p.id,p.key);if(o.payment_state==='pending'){try{o=await S.verify(o)}catch(e){if(e.upstreamStatus!==404)throw e}}if(o.refund_id&&o.refund_state!=='SUCCESS'){try{o=await S.refund(o)}catch(e){if(e.upstreamStatus!==404)throw e}}return S.reply(res,200,S.safeOrder(o))}
 if(action==='request'){const o=await S.owned(p.id,p.key);const kind=S.str(p.kind,10);if(o.payment_state!=='paid'||o.refund_id||!((kind==='cancel'&&['unfulfilled','packing'].includes(o.shipment_state))||(kind==='return'&&o.shipment_state==='delivered')))S.fail(409,'Request not eligible; contact support');const reason=S.str(p.reason,500);await S.rest('ep_shop_orders','?id=eq.'+o.id+'&request_kind=is.null&refund_id=is.null&payment_state=eq.paid&shipment_state=eq.'+o.shipment_state,{method:'PATCH',body:{request_kind:kind,request_reason:reason}});return S.reply(res,200,{received:true})}
 S.fail(404,'Unknown operation');
});
