'use strict';
const S=require('../lib/shop.cjs');
module.exports=S.guard(async(req,res)=>{
 const q=new URL(req.url,'https://local.invalid').searchParams, action=q.get('action')||'catalogue';
 if(req.method==='GET'&&action==='catalogue')return S.reply(res,200,await S.catalogue());
 if(req.method!=='POST')S.fail(405,'Method not allowed');
 const origin=req.headers.origin;if(origin&&origin!==S.baseSite())S.fail(403,'Origin not allowed');
 const p=await S.json(req);if(!p||typeof p!=='object'||Array.isArray(p))S.fail(400,'Invalid request');
 if(action==='quote')return S.reply(res,200,await S.quote(p));
 if(action==='create')return S.reply(res,200,await S.create(p));
 if(action==='status'){let o=await S.owned(p.id,p.key);if(o.payment_state==='pending'){try{o=await S.verify(o)}catch(e){if(e.upstreamStatus!==404)throw e}}return S.reply(res,200,S.safeOrder(o))}
 if(action==='request')S.fail(503,'Please contact publication support for cancellation or return requests.');
 S.fail(404,'Unknown operation');
});
