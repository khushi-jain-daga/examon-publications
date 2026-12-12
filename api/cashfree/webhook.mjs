import S from '../../lib/shop.cjs';
export async function POST(request){
 try{
  const len=Number(request.headers.get('content-length')||0);if(len>65536)return Response.json({error:'Body too large'},{status:413});
  const body=Buffer.from(await request.arrayBuffer());if(body.length>65536)return Response.json({error:'Body too large'},{status:413});
  const ts=request.headers.get('x-webhook-timestamp'),sig=request.headers.get('x-webhook-signature');
  // Do not parse or reserialize before authenticating the standard payment/refund signature.
  if(!S.signed(body,ts,sig,S.required('CASHFREE_SECRET_KEY')))return Response.json({error:'Signature verification failed'},{status:401});
  let e;try{e=JSON.parse(body.toString('utf8'))}catch{return Response.json({error:'Malformed JSON'},{status:400})}
  const id=e?.data?.order?.order_id||e?.data?.refund?.order_id;const type=String(e?.type||'');
  if(/^EPT-[a-f0-9]{32}$/.test(id||'')){S.sandboxOnly();if(['PAYMENT_SUCCESS_WEBHOOK','PAYMENT_FAILED_WEBHOOK','PAYMENT_USER_DROPPED_WEBHOOK'].includes(type)){if(type==='PAYMENT_SUCCESS_WEBHOOK')await S.rest('ep_sandbox_webhook_receipts','?on_conflict=order_ref',{method:'POST',body:{order_ref:id,event_type:type},prefer:'resolution=merge-duplicates'});else await S.rest('ep_sandbox_webhook_receipts','?on_conflict=order_ref',{method:'POST',body:{order_ref:id,event_type:type},prefer:'resolution=ignore-duplicates'});}console.info('Examon sandbox diagnostic webhook',{order_id:id,type:['PAYMENT_SUCCESS_WEBHOOK','PAYMENT_FAILED_WEBHOOK','PAYMENT_USER_DROPPED_WEBHOOK'].includes(type)?type:'OTHER'});return Response.json({received:true,sandbox_test:true});}
  if(!/^EP-[a-f0-9]{32}$/.test(id||''))return Response.json({received:true});
  const o=await S.order('ep_'+id.slice(3));if(!o)return Response.json({received:true});
  const event=S.hash(body);
  if(type.includes('REFUND')){
   // A standard refund is independently checked against Cashfree before updating.
   return Response.json({error:'Refund requires manual reconciliation'},{status:503});
  }else if(['PAYMENT_SUCCESS_WEBHOOK','PAYMENT_FAILED_WEBHOOK','PAYMENT_USER_DROPPED_WEBHOOK'].includes(type)){
   const verified=await S.verify(o,{requireReporting:true});
   if(type==='PAYMENT_SUCCESS_WEBHOOK'&&verified.payment_state==='pending')return Response.json({error:'Payment verification pending; retry delivery'},{status:503});
   if(['expired','review'].includes(verified.payment_state)){const report=await (await import('../../lib/sheets.cjs')).default.syncAfterPayment();if(report.state!=='synced')return Response.json({error:'Order reporting pending; retry delivery'},{status:503})}
  }
  return Response.json({received:true});
 }catch(e){return Response.json({error:e.status?e.message:'Webhook processing failed'},{status:e.status||500})}
}
