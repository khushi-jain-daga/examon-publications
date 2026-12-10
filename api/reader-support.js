'use strict';
const S=require('../lib/shop.cjs'),R=require('../lib/reader-support.cjs');
module.exports=S.guard(async(req,res)=>{
 const action=new URL(req.url,'https://local.invalid').searchParams.get('action')||'submit';
 if(action==='submit'){if(req.method!=='POST')S.fail(405,'Method not allowed');return S.reply(res,201,await R.submit(req,await S.json(req)))}
 await S.staff(req);
 if(action==='inbox'&&req.method==='GET'){const q=new URL(req.url,'https://local.invalid').searchParams,offset=S.int(Number(q.get('offset')||0),0,100000);const status=q.get('status')||'all';if(status!=='all'&&!R.statuses.includes(status))S.fail(400,'Invalid filter');const rows=await S.rest('ep_reader_reports','?select=id,kind,reader_name,reader_email,book_title,edition,page_number,question_number,chapter,topic,issue,suggested_answer,status,staff_note,email_state,created_at,updated_at&order=created_at.desc,id&limit=51&offset='+offset+(status==='all'?'':'&status=eq.'+status));return S.reply(res,200,{reports:rows.slice(0,50),has_more:rows.length>50,email_configured:R.emailConfigured()})}
 if(req.method!=='POST')S.fail(405,'Method not allowed');R.origin(req);const p=await S.json(req),id=R.uuid(p.id);
 if(action==='update'){if(!R.statuses.includes(p.status))S.fail(400,'Invalid status');const note=R.field(p.staff_note||'',2000);const rows=await S.rest('ep_reader_reports','?id=eq.'+id,{method:'PATCH',body:{status:p.status,staff_note:note,updated_at:new Date().toISOString()},prefer:'return=representation'});if(!rows?.length)S.fail(404,'Report not found');return S.reply(res,200,{ok:true})}
 if(action==='notify'){if(!R.emailConfigured())S.fail(503,'Email provider is not configured');return S.reply(res,200,{email_state:await R.notify(id)})}
 S.fail(404,'Unknown operation');
});
