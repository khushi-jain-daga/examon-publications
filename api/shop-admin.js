'use strict';
const S=require('../lib/shop.cjs');const T=require('../lib/cashfree-test.cjs');
module.exports=S.guard(async(req,res)=>{
 const q=new URL(req.url,'https://local.invalid').searchParams,action=q.get('action')||'overview';await S.staff(req);
 if(req.method==='GET'&&action==='checkout-readiness')return S.reply(res,200,await require('../lib/checkout-readiness.cjs').run());
 if(req.method==='GET'&&action==='catalogue-management'){
 const [s,products,live]=await Promise.all([S.settings(),S.allRows('ep_shop_products','?order=product_id'),S.rest('ep_publication_live','?id=eq.1&select=payload')]);
 return S.reply(res,200,{products:products.map(S.productRow),books:(live[0]?.payload?.books||[]).filter(b=>b.status==='published'&&S.directBook(b)).map(b=>({id:String(b.id),title:b.title})),shipping_paise:s.shipping_fee_paise,free_over_paise:s.free_shipping_threshold_paise,handling_fee_paise:s.handling_fee_paise??null,checkout_enabled:s.checkout_enabled===true});
 }
 if(req.method==='GET'&&action==='overview'){
 const [s,products,orders,live,outbox,pins]=await Promise.all([S.settings(),S.allRows('ep_shop_products','?order=product_id'),S.rest('ep_shop_orders','?order=created_at.desc,id&limit=100'),S.rest('ep_publication_live','?id=eq.1&select=payload'),S.rest('ep_shop_notification_outbox','?order=created_at.desc,id&limit=100'),S.configuredMode()==='production'?Promise.resolve([]):S.allRows('ep_shop_serviceability','?enabled=eq.true&order=pin')]);
 const mapped=(await S.labelOrderEnvironments(await S.related(orders))).map(({access_hash,request_hash,...o})=>o);
 return S.reply(res,200,{settings:{enabled:S.ready(s)&&S.checkoutAllowed(),payment_mode:S.configuredMode(),delivery_mode:S.configuredMode()==='production'?'india_pin_format':'confirmed_pins',shipping_pins:pins.map(x=>x.pin),shipping_paise:s.shipping_fee_paise,free_over_paise:s.free_shipping_threshold_paise,merchant_confirmed:s.merchant_confirmed,policy_confirmed:s.policy_confirmed,shipping_confirmed:s.shipping_confirmed,policy_version:s.policy_version,checkout_enabled:s.checkout_enabled===true,cashfree_sandbox:S.configuredMode()==='sandbox',cashfree_configured:!!(S.env.CASHFREE_APP_ID&&S.env.CASHFREE_SECRET_KEY)},products:products.map(S.productRow),orders:mapped,catalogue_initialized:!!live[0]?.payload,books:(live[0]?.payload?.books||[]).filter(b=>b.status==='published'&&S.directBook(b)).map(b=>({id:String(b.id),title:b.title})),outbox:outbox.map(n=>({...n,kind:n.event_key}))});
 }
 if(req.method!=='POST')S.fail(405,'Method not allowed');if(req.headers.origin&&req.headers.origin!==S.baseSite())S.fail(403,'Origin not allowed');const p=await S.json(req);
 if(action==='webhook-check'){if(req.headers.origin!==S.baseSite())S.fail(403,'Origin not allowed');const id=T.testId(p.id),r=await S.rest('ep_sandbox_webhook_receipts','?order_ref=eq.'+id+'&select=event_type,received_at');return S.reply(res,200,{received:r?.[0]?.event_type==='PAYMENT_SUCCESS_WEBHOOK',event:r?.[0]?.event_type||null,received_at:r?.[0]?.received_at||null})}
 if(action==='order-email-test'){if(req.headers.origin!==S.baseSite())S.fail(403,'Origin not allowed');return S.reply(res,200,await require('../lib/order-email.cjs').test())}
 if(action==='sheet-write-test'){if(req.headers.origin!==S.baseSite())S.fail(403,'Origin not allowed');return S.reply(res,200,await require('../lib/sheets.cjs').testWrite())}
 if(action==='sandbox-create'||action==='sandbox-status'){try{return S.reply(res,200,action==='sandbox-create'?await T.create():await T.status(p.id))}catch(e){return S.reply(res,502,T.diagnostic(e))}}
 if(action==='launch-approved')S.fail(409,'Use Commerce Studio settings to confirm actual merchant, policies, delivery and checkout configuration.');
 if(action==='add-pins'){
  const pins=Array.isArray(p.pins)?[...new Set(p.pins.map(S.pin))]:[];if(!pins.length||pins.length>1000||p.confirmed!==true)S.fail(400,'Explicitly confirm actual serviceability and enter 1–1000 PIN codes');
  const s=await S.settings();if(s.checkout_enabled)S.fail(409,'Disable checkout before changing serviceability');
  await S.rest('ep_shop_serviceability','?on_conflict=pin',{method:'POST',body:pins.map(pin=>({pin,enabled:true,checked_at:new Date().toISOString()})),prefer:'resolution=merge-duplicates'});
 }else if(action==='disable-pin'){
  if(p.confirmed!==true)S.fail(400,'Confirmation required');const s=await S.settings();if(s.checkout_enabled)S.fail(409,'Disable checkout before changing serviceability');
  await S.rest('ep_shop_serviceability','?pin=eq.'+S.pin(p.pin),{method:'PATCH',body:{enabled:false,checked_at:new Date().toISOString()}});
 }else if(action==='handling-fees'){
  if(req.headers.origin!==S.baseSite())S.fail(403,'Origin not allowed');
  const handling=S.int(p.handling_fee_paise,0,100000),s=await S.settings();if(!Number.isInteger(s.handling_fee_paise))S.fail(503,'Handling fee migration is not installed');
  if(handling>0){const products=await S.allRows('ep_shop_products','?active=eq.true&authorized_for_direct_sale=eq.true&order=product_id');if(products.some(x=>x.price_paise+handling>x.mrp_paise))S.fail(400,'Handling-inclusive price must not exceed a direct-sale book MRP. Adjust the base price first.');}
  const result=await S.rest('ep_shop_settings','?id=eq.1',{method:'PATCH',body:{handling_fee_paise:handling},prefer:'return=representation'});if(result?.length!==1||result[0].handling_fee_paise!==handling)S.fail(502,'Handling fee write not confirmed');
  return S.reply(res,200,{ok:true,handling_fee_paise:handling});
 }else if(action==='delivery-fees'){
  if(req.headers.origin!==S.baseSite())S.fail(403,'Origin not allowed');const shipping=S.int(p.shipping_paise,0,1000000),free=p.free_over_paise===null?null:S.int(p.free_over_paise,1,100000000);
  const previous=await S.settings();if(previous.shipping_confirmed!==true)S.fail(409,'Confirm actual delivery arrangements in Commerce Studio first');
  const result=await S.rest('ep_shop_settings','?id=eq.1',{method:'PATCH',body:{shipping_fee_paise:shipping,free_shipping_threshold_paise:free},prefer:'return=representation'});
  if(result?.length!==1||result[0].shipping_fee_paise!==shipping||result[0].free_shipping_threshold_paise!==free)S.fail(502,'Delivery fee write not confirmed');
  return S.reply(res,200,{ok:true,shipping_paise:shipping,free_over_paise:free});
 }else if(action==='settings'){
  const s=await S.settings(),pins=S.configuredMode()==='production'?[]:await S.allRows('ep_shop_serviceability','?enabled=eq.true&order=pin');
  const shipping=p.shipping_paise===null?null:S.int(p.shipping_paise,0,1000000),free=p.free_over_paise===null?null:S.int(p.free_over_paise,1,100000000);
  const merchant=p.merchant_confirmed===true,policy=p.policy_confirmed===true,delivery=p.shipping_confirmed===true,version=typeof p.policy_version==='string'?p.policy_version.trim():'';
  if(version.length>200)S.fail(400,'Policy version too long');if(policy&&!version)S.fail(400,'Enter the actual published policy version');if(delivery&&((S.configuredMode()!=='production'&&!pins.length)||shipping===null))S.fail(400,'Confirm serviceable PINs and shipping fee first');
  if(p.enabled===true){S.requireCheckout();if((S.configuredMode()!=='production'&&!pins.length)||shipping===null||!merchant||!policy||!delivery||!version)S.fail(409,'All real merchant, policy and delivery confirmations are required');await S.productionPreflight();}
  await S.rest('ep_shop_settings','?id=eq.1',{method:'PATCH',body:{checkout_enabled:p.enabled===true,merchant_confirmed:merchant,policy_confirmed:policy,shipping_confirmed:delivery,policy_version:version||s.policy_version,shipping_fee_paise:shipping,free_shipping_threshold_paise:free}});
 }else if(action==='product'){
 const id=S.sku(p.id),live=await S.rest('ep_publication_live','?id=eq.1&select=payload'),book=(live[0]?.payload?.books||[]).find(b=>String(b.id)===id&&b.status==='published');if(!book)S.fail(400,'Publish the book first');if(!S.directBook(book))S.fail(409,'Retailer-only book cannot be enabled for direct sale');
 const track=p.track_stock!==false;const price=S.int(p.price_paise,100,100000000),mrp=S.int(p.mrp_paise,price,100000000),grams=S.int(p.grams,1,1000000),delta=S.int(p.stock_delta,-1000000,1000000);if(p.enabled===true&&price+((await S.settings()).handling_fee_paise??0)>mrp)S.fail(400,'Handling-inclusive price must not exceed MRP');
 const old=(await S.rest('ep_shop_products','?product_id=eq.'+id))[0],row={title:book.title,price_paise:price,mrp_paise:mrp,packed_grams:grams,track_stock:track,active:p.enabled===true,authorized_for_direct_sale:p.enabled===true,updated_at:new Date().toISOString()};
 if(!track&&delta!==0)S.fail(400,'Stock adjustment must be zero when tracking is off');if(!old){if(delta<0)S.fail(400,'Initial stock cannot be negative');await S.rest('ep_shop_products','',{method:'POST',body:{...row,product_id:id,sku:id,stock_on_hand:delta,reserved_units:0}})}
 else{const next=old.stock_on_hand+delta;if(next<old.reserved_units||next>1000000)S.fail(409,'Cannot reduce stock below held reservations');const result=await S.rest('ep_shop_products','?product_id=eq.'+id+'&stock_on_hand=eq.'+old.stock_on_hand+'&reserved_units=eq.'+old.reserved_units+'&updated_at=eq.'+encodeURIComponent(old.updated_at),{method:'PATCH',body:{...row,stock_on_hand:next},prefer:'return=representation'});if(!result?.length)S.fail(409,'Inventory changed; refresh and retry')}
 }else if(action==='reconcile'){const o=await S.order(S.idCheck(p.id));if(!o)S.fail(404,'Order not found');return S.reply(res,200,S.safeOrder(await S.verify(o)))}
 else if(['dispatch','refund'].includes(action))S.fail(503,'This action requires verification of existing database status constraints. No changes made.');
 else S.fail(404,'Unknown operation');return S.reply(res,200,{ok:true});
});
