'use strict';
const S=require('../lib/shop.cjs');
module.exports=S.guard(async(req,res)=>{
 const q=new URL(req.url,'https://local.invalid').searchParams,action=q.get('action')||'overview';await S.staff(req);
 if(req.method==='GET'&&action==='overview'){
 const [s,products,orders,live,outbox,pins]=await Promise.all([S.settings(),S.allRows('ep_shop_products','?order=product_id'),S.rest('ep_shop_orders','?order=created_at.desc,id&limit=100'),S.rest('ep_publication_live','?id=eq.1&select=payload'),S.rest('ep_shop_notification_outbox','?order=created_at.desc,id&limit=100'),S.allRows('ep_shop_serviceability','?enabled=eq.true&order=pin')]);
 const mapped=(await S.related(orders)).map(({access_hash,request_hash,...o})=>o);
 return S.reply(res,200,{settings:{enabled:S.ready(s)&&S.env.CASHFREE_ENV?.toLowerCase()==='sandbox',shipping_pins:pins.map(x=>x.pin),shipping_paise:s.shipping_fee_paise,free_over_paise:s.free_shipping_threshold_paise,merchant_confirmed:s.merchant_confirmed,policy_confirmed:s.policy_confirmed,shipping_confirmed:s.shipping_confirmed,policy_version:s.policy_version},products:products.map(S.productRow),orders:mapped,books:(live[0]?.payload?.books||[]).filter(b=>b.status==='published').map(b=>({id:String(b.id),title:b.title})),outbox:outbox.map(n=>({...n,kind:n.event_key}))});
 }
 if(req.method!=='POST')S.fail(405,'Method not allowed');if(req.headers.origin&&req.headers.origin!==S.baseSite())S.fail(403,'Origin not allowed');const p=await S.json(req);
 if(action==='settings'){
 const s=await S.settings(),pins=(await S.allRows('ep_shop_serviceability','?enabled=eq.true&order=pin')).map(x=>x.pin).sort(),asked=Array.isArray(p.shipping_pins)?[...new Set(p.shipping_pins.map(S.pin))].sort():[];
 if(JSON.stringify(pins)!==JSON.stringify(asked))S.fail(409,'Manage serviceable PIN codes in the existing Supabase serviceability table first.');
 const shipping=p.shipping_paise===null?null:S.int(p.shipping_paise,0,1000000),free=p.free_over_paise===null?null:S.int(p.free_over_paise,1,100000000);
 if(p.enabled===true){S.mode();if(!pins.length||shipping===null||!s.merchant_confirmed||!s.policy_confirmed||!s.shipping_confirmed||!s.policy_version)S.fail(409,'Confirm merchant, policy, shipping and serviceability in the existing database first.')}
 await S.rest('ep_shop_settings','?id=eq.1',{method:'PATCH',body:{checkout_enabled:p.enabled===true,shipping_fee_paise:shipping,free_shipping_threshold_paise:free}});
 }else if(action==='product'){
 const id=S.sku(p.id),live=await S.rest('ep_publication_live','?id=eq.1&select=payload'),book=(live[0]?.payload?.books||[]).find(b=>String(b.id)===id&&b.status==='published');if(!book)S.fail(400,'Publish the book first');
 const price=S.int(p.price_paise,100,100000000),mrp=S.int(p.mrp_paise,price,100000000),grams=S.int(p.grams,1,1000000),delta=S.int(p.stock_delta,-1000000,1000000);
 const old=(await S.rest('ep_shop_products','?product_id=eq.'+id))[0],row={title:book.title,price_paise:price,mrp_paise:mrp,packed_grams:grams,active:p.enabled===true,authorized_for_direct_sale:p.enabled===true,updated_at:new Date().toISOString()};
 if(!old){if(delta<0)S.fail(400,'Initial stock cannot be negative');await S.rest('ep_shop_products','',{method:'POST',body:{...row,product_id:id,sku:id,stock_on_hand:delta,reserved_units:0}})}
 else{const next=old.stock_on_hand+delta;if(next<old.reserved_units||next>1000000)S.fail(409,'Cannot reduce stock below held reservations');const result=await S.rest('ep_shop_products','?product_id=eq.'+id+'&stock_on_hand=eq.'+old.stock_on_hand+'&reserved_units=eq.'+old.reserved_units+'&updated_at=eq.'+encodeURIComponent(old.updated_at),{method:'PATCH',body:{...row,stock_on_hand:next},prefer:'return=representation'});if(!result?.length)S.fail(409,'Inventory changed; refresh and retry')}
 }else if(action==='reconcile'){const o=await S.order(S.idCheck(p.id));if(!o)S.fail(404,'Order not found');return S.reply(res,200,S.safeOrder(await S.verify(o)))}
 else if(['dispatch','refund'].includes(action))S.fail(503,'This action requires verification of existing database status constraints. No changes made.');
 else S.fail(404,'Unknown operation');return S.reply(res,200,{ok:true});
});
