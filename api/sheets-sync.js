'use strict';
const S=require('../lib/shop.cjs');const {sync}=require('../lib/sheets.cjs');
module.exports=S.guard(async(req,res)=>{if(req.method==='POST'){await S.staff(req);if(req.headers.origin&&req.headers.origin!==S.baseSite())S.fail(403,'Origin not allowed')}else if(req.method==='GET'){const key=process.env.CRON_SECRET;if(!key||!S.equal(req.headers.authorization,'Bearer '+key))S.fail(401,'Unauthorized')}else S.fail(405,'Method not allowed');return S.reply(res,200,await sync())});
