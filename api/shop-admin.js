'use strict';
const S=require('../lib/shop.cjs');
module.exports=S.guard(async(req,res)=>{
 const q=new URL(req.url,'https://local.invalid').searchParams,action=q.get('action')||'overview';await S.staff(req);
 if(req.method==='GET'&&action==='overview'){
  const [settings,products,coupons,orders,live,outbox]=await Promise.all([S.rest('ep_shop_settings','?id=eq.1'),S.rest('ep_shop_products','?order=title'),S.rest('ep_shop_coupons','?order=code'),S.rest('ep_shop_orders','?select=id,customer,lines,subtotal_paise,shipping_paise,discount_paise,total_paise,payment_state,shipment_state,courier,awb,tracking_url,request_kind,request_reason,refund_id,refund_state,created_at&order=created_at.desc&limit=100'),S.rest('ep_publication_live','?id=eq.1&select=payload'),S.rest('ep_shop_outbox','?order=created_at.desc&limit=100')]);
  return S.reply(res,200,{settings:settings[0],products,coupons,orders,books:(live[0]?.payload?.books||[]).filter(b=>b.status==='published').map(b=>({id:b.id,title:b.title})),outbox});
 }
 if(req.method!=='POST')S.fail(405,'Method not allowed');const p=await S.json(req);
 if(action==='settings'){
  const pins=Array.isArray(p.shipping_pins)?[...new Set(p.shipping_pins.map(S.pin))]:[];if(pins.length>20000)S.fail(400,'Too many PIN codes');const shipping=p.shipping_paise===null?null:S.int(p.shipping_paise,0,1000000);const free=p.free_over_paise===null?null:S.int(p.free_over_paise,1,100000000);if(p.enabled===true&&(!pins.length||shipping===null))S.fail(400,'Confirm rates and PIN codes before enabling');if(p.enabled===true)S.mode();await S.rest('ep_shop_settings','?id=eq.1',{method:'PATCH',body:{enabled:p.enabled===true,shipping_pins:pins,shipping_paise:shipping,free_over_paise:free,updated_at:new Date().toISOString()}});
 }else if(action==='product'){
  const id=S.sku(p.id),live=await S.rest('ep_publication_live','?id=eq.1&select=payload'),book=(live[0]?.payload?.books||[]).find(b=>b.id===id&&b.status==='published');if(!book)S.fail(400,'Publish the book in Admin Studio first');const price=S.int(p.price_paise,100,100000000);const mrp=S.int(p.mrp_paise,price,100000000);const grams=S.int(p.grams,1,1000000);const delta=S.int(p.stock_delta,-1000000,1000000);
  await S.rpc('ep_shop_set_product',{p_id:id,p_title:book.title,p_price:price,p_mrp:mrp,p_grams:grams,p_delta:delta,p_enabled:p.enabled===true});
 }else if(action==='coupon'){
  const code=S.coupon(p.code);if(!code)S.fail(400,'Coupon required');await S.rest('ep_shop_coupons','?on_conflict=code',{method:'POST',body:{code,amount_paise:S.int(p.amount_paise,1,100000000),min_paise:S.int(p.min_paise,0,100000000),enabled:p.enabled===true},prefer:'resolution=merge-duplicates'});
 }else if(action==='reconcile'||action==='dispatch'||action==='refund'){
  let o=await S.order(S.idCheck(p.id));if(!o)S.fail(404,'Order not found');if(action==='reconcile'){o=await S.verify(o);if(o.refund_id)o=await S.refund(o);return S.reply(res,200,S.safeOrder(o))}
  if(action==='refund'){o=await S.rpc('ep_shop_refund_prepare',{p_id:o.id});return S.reply(res,200,S.safeOrder(await S.refund(o,true)))}
  const url=p.tracking_url?S.str(p.tracking_url,500):'';if(url){let u;try{u=new URL(url)}catch{S.fail(400,'Invalid tracking URL')}if(u.protocol!=='https:'||u.username||u.password)S.fail(400,'Tracking URL must be HTTPS')}
  return S.reply(res,200,S.safeOrder(await S.rpc('ep_shop_dispatch',{p_id:o.id,p_state:S.str(p.state,20),p_courier:p.courier?S.str(p.courier,100):'',p_awb:p.awb?S.str(p.awb,100):'',p_url:url})));
 }else S.fail(404,'Unknown operation');
 S.reply(res,200,{ok:true});
});
