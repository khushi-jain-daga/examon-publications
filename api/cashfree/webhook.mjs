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
  if(!/^ep_[a-f0-9]{32}$/.test(id||''))return Response.json({received:true});
  const o=await S.order(id);if(!o)return Response.json({received:true});
  const event=S.hash(body);
  if(type.includes('REFUND')){
   // A standard refund is independently checked against Cashfree before updating.
   if(o.refund_id)await S.refund(o);else await S.rpc('ep_shop_observe',{p_id:id,p_state:'review',p_payment_id:null,p_event:event});
  }else if(['PAYMENT_SUCCESS_WEBHOOK','PAYMENT_FAILED_WEBHOOK','PAYMENT_USER_DROPPED_WEBHOOK'].includes(type))await S.verify(o,event);
  return Response.json({received:true});
 }catch(e){return Response.json({error:e.status?e.message:'Webhook processing failed'},{status:e.status||500})}
}
