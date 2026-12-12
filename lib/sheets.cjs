'use strict';
const crypto=require('node:crypto');
const S=require('./shop.cjs');
const enc=x=>Buffer.from(JSON.stringify(x)).toString('base64url');
function config(){let c;try{c=JSON.parse(S.required('GOOGLE_SHEETS_SERVICE_ACCOUNT_JSON'))}catch{S.fail(503,'Google Sheets service account is not configured')};const id=S.required('GOOGLE_SHEETS_ID');if(!/^[A-Za-z0-9_-]{20,150}$/.test(id)||!c.client_email||!c.private_key)S.fail(503,'Google Sheets configuration is invalid');return {id,c}}
async function request(url,opts){let r;try{r=await fetch(url,{...opts,signal:AbortSignal.timeout(10000)})}catch{S.fail(502,'Google Sheets connection unavailable')};let j;try{j=await r.json()}catch{}if(!r.ok)S.fail(502,'Google Sheets request rejected; check API access and spreadsheet sharing');return j}
async function access(c){const now=Math.floor(Date.now()/1000),unsigned=enc({alg:'RS256',typ:'JWT'})+'.'+enc({iss:c.client_email,scope:'https://www.googleapis.com/auth/spreadsheets',aud:'https://oauth2.googleapis.com/token',iat:now,exp:now+3600});let signature;try{signature=crypto.sign('RSA-SHA256',Buffer.from(unsigned),c.private_key).toString('base64url')}catch{S.fail(503,'Google service account key is invalid')};const j=await request('https://oauth2.googleapis.com/token',{method:'POST',headers:{'Content-Type':'application/x-www-form-urlencoded'},body:new URLSearchParams({grant_type:'urn:ietf:params:oauth:grant-type:jwt-bearer',assertion:unsigned+'.'+signature})});if(!j?.access_token)S.fail(502,'Google authentication failed');return j.access_token}
async function all(table,select,order){let result=[];for(let offset=0;offset<100000;offset+=500){const a=await S.rest(table,'?select='+select+'&order='+order+'&limit=500&offset='+offset);if(!Array.isArray(a))S.fail(502,'Invalid database response');result.push(...a);if(a.length<500)return result}S.fail(503,'Export size limit reached; no partial spreadsheet written')}
const cell=v=>({userEnteredValue:typeof v==='number'&&Number.isFinite(v)?{numberValue:v}:typeof v==='boolean'?{boolValue:v}:{stringValue:String(v??'').slice(0,49000)}});
const money=v=>v==null?'':v/100;
function build(orders,products){return {
 'Examon Orders':[['Order ID','Created','Updated','Customer','Phone','Email','Address','City','State','PIN','Books','Subtotal INR','Shipping INR','Total INR','Payment status','Payment ID','Shipment status','Courier','AWB','Tracking URL','Request','Request reason','Refund ID','Refund state','Refund INR','Payment environment','Handling INR'],...orders.map(o=>{const c=o.customer||{};return [o.id,o.created_at,o.updated_at,c.name,c.phone,c.email,c.address,c.city,c.state,c.pin,(o.lines||[]).map(l=>l.title+' x '+l.qty).join('; '),money(o.subtotal_paise),money(o.shipping_paise),money(o.total_paise),o.payment_state,o.payment_id,o.shipment_state,o.courier,o.awb,o.tracking_url,o.request_kind,o.request_reason,o.refund_id,o.refund_state,money(o.refund_paise),o.payment_environment||'unknown',money(o.handling_paise??0)]})],
 'Examon Order Items':[['Order ID','Book ID','Title','Quantity','Unit price INR','Line amount INR','Packed weight grams','Payment environment','Handling per copy INR'],...orders.flatMap(o=>(o.lines||[]).map(l=>[o.id,l.id,l.title,l.qty,money(l.unit_paise),money(l.unit_paise*l.qty),l.grams,o.payment_environment||'unknown',money(l.handling_unit_paise??0)]))],
 'Examon Inventory':[['Book ID','Title','Selling price INR','MRP INR','Available stock','Weight grams','Enabled','Updated'],...products.map(p=>[p.id,p.title,money(p.price_paise),money(p.mrp_paise),p.track_stock?p.stock:'Not tracked',p.grams,p.enabled,p.updated_at])],
 'Examon Sync':[['Last exported UTC','Orders','Books','Note'],[new Date().toISOString(),orders.length,products.length,'Reporting snapshot; edit in Commerce Studio, not these tabs.']]
}}
function snapshotVersion(orders,products){return JSON.stringify([orders.map(o=>[o.id,o.updated_at,o.status,o.reservation_status]),products.map(p=>[p.product_id,p.updated_at,p.stock_on_hand,p.reserved_units,p.price_paise,p.mrp_paise,p.packed_grams,p.active,p.authorized_for_direct_sale])])}
async function sync(retry=true){const {id,c}=config(),[rawOrders,rawProducts]=await Promise.all([S.allRows('ep_shop_orders','?order=created_at.asc,id.asc'),S.allRows('ep_shop_products','?order=product_id')]);const orders=await S.labelOrderEnvironments(await S.related(rawOrders)),products=rawProducts.map(S.productRow);const tabs=build(orders,products),token=await access(c),base='https://sheets.googleapis.com/v4/spreadsheets/'+id,headers={Authorization:'Bearer '+token,'Content-Type':'application/json'};const meta=await request(base+'?fields=sheets(properties(sheetId,title,gridProperties))',{headers});const used=new Set((meta.sheets||[]).map(s=>s.properties.sheetId));const requests=[];for(const [title,values] of Object.entries(tabs)){const existing=(meta.sheets||[]).find(s=>s.properties.title===title)?.properties;let sheetId=existing?.sheetId;const rowCount=Math.max(100,values.length),columnCount=values[0].length;if(sheetId==null){do{sheetId=crypto.randomInt(1,2147483647)}while(used.has(sheetId));used.add(sheetId);requests.push({addSheet:{properties:{sheetId,title,gridProperties:{rowCount,columnCount,frozenRowCount:1}}}})}else{requests.push({updateSheetProperties:{properties:{sheetId,gridProperties:{rowCount:Math.max(rowCount,existing.gridProperties.rowCount),columnCount:Math.max(columnCount,existing.gridProperties.columnCount),frozenRowCount:1}},fields:'gridProperties(rowCount,columnCount,frozenRowCount)'}})}requests.push({updateCells:{range:{sheetId,startRowIndex:0,endRowIndex:Math.max(rowCount,existing?.gridProperties.rowCount||0),startColumnIndex:0,endColumnIndex:columnCount},rows:values.map(row=>({values:row.map(cell)})),fields:'userEnteredValue'}});requests.push({repeatCell:{range:{sheetId,startRowIndex:0,endRowIndex:1,startColumnIndex:0,endColumnIndex:columnCount},cell:{userEnteredFormat:{backgroundColor:{red:.09,green:.19,blue:.32},textFormat:{bold:true,foregroundColor:{red:1,green:1,blue:1}},wrapStrategy:'WRAP'}},fields:'userEnteredFormat'}})}
const checkout=await checkoutUpdates(orders,meta,base,headers);requests.push(...checkout.requests);const body=JSON.stringify({requests});if(Buffer.byteLength(body)>8000000)S.fail(503,'Export exceeds safe batch size; no partial spreadsheet written');await request(base+':batchUpdate',{method:'POST',headers,body});const [latestOrders,latestProducts]=await Promise.all([S.allRows('ep_shop_orders','?order=created_at.asc,id.asc'),S.allRows('ep_shop_products','?order=product_id')]);if(snapshotVersion(rawOrders,rawProducts)!==snapshotVersion(latestOrders,latestProducts)){if(retry)return sync(false);S.fail(503,'Reporting data changed during export; retry synchronization')}return {orders:orders.length,products:products.length,checkout_updated:checkout.matched,checkout_missing:checkout.missing,checkout_missing_ids:checkout.missingIds}}
async function syncAfterPayment(){try{if(!configured())return {state:'not_configured'};const result=await sync();return {state:'synced',...result}}catch{console.warn('Examon payment reporting sync failed; retry via Commerce Studio');return {state:'pending'}}}
const intakeTitle='Examon Checkout';
const intakeHeaders=['Order reference','Submitted UTC','Name','Phone','Email','Address','City','State','PIN','Books','Subtotal INR','Shipping INR','Total INR','State at submission','Mode'];

const currentIntakeHeaders=intakeHeaders.map((v,i)=>i===13?'Payment status':v);
function validIntakeHeader(values){return [intakeHeaders,currentIntakeHeaders].some(h=>JSON.stringify(values)===JSON.stringify(h))}
function checkoutPaymentStatus(o){
 if(o.payment_state==='paid')return o.payment_id?(o.payment_environment==='production'?'PAID':'SANDBOX PAID'):'PAYMENT REVIEW';
 if(o.payment_state==='review')return 'PAYMENT REVIEW';
 if(o.payment_state==='expired')return 'EXPIRED / CANCELLED';
 return null;
}
function checkoutStatusRequests(orders,refs,headers,sheetId){
 if(!validIntakeHeader(headers))S.fail(503,'Checkout sheet headers do not match the required template');
 const rows=new Map(),duplicate=new Set();
 for(let i=1;i<refs.length;i++){const id=String(refs[i]?.[0]||'');if(!id)continue;if(rows.has(id))duplicate.add(id);else rows.set(id,i)}
 const req=[],missingIds=[],statusCell=(row,value)=>({updateCells:{start:{sheetId,rowIndex:row,columnIndex:13},rows:[{values:[cell(value)]}],fields:'userEnteredValue'}});
 if(headers[13]!==currentIntakeHeaders[13])req.push(statusCell(0,currentIntakeHeaders[13]));
 let matched=0,missing=0;
 for(const o of orders){
  const status=checkoutPaymentStatus(o);if(!status)continue;
  if(duplicate.has(o.id))S.fail(409,'Duplicate checkout reference; review the sheet before synchronization');
  const row=rows.get(o.id);if(row===undefined){missing++;missingIds.push(o.id);continue}
  req.push(statusCell(row,status));matched++;
 }
 return {requests:req,matched,missing,missingIds};
}
async function checkoutUpdates(orders,meta,base,headers){
 const sheet=(meta.sheets||[]).find(x=>x.properties.title===intakeTitle)?.properties;
 if(!sheet)S.fail(503,'Examon Checkout tab is missing');
 const read=range=>request(base+'/values/'+encodeURIComponent(range)+'?valueRenderOption=UNFORMATTED_VALUE',{headers});
 const [top,refs]=await Promise.all([read("'"+intakeTitle+"'!A1:O1"),read("'"+intakeTitle+"'!A1:A")]);
 return checkoutStatusRequests(orders,refs.values||[],top.values?.[0],sheet.sheetId);
}

function intakeValues(r){const p=r.payload,c=p.customer,q=r.quote;return [S.publicId(r.id),r.created_at,c.name,c.phone,c.email,c.address,c.city,c.state,c.pin,q.lines.map(l=>l.title+' × '+l.qty).join('; '),q.subtotal_paise/100,q.shipping_paise/100,q.total_paise/100,'AWAITING PAYMENT',q.payment_environment==='production'?'PRODUCTION':'SANDBOX']}
async function saveIntake(r){const {id,c}=config(),token=await access(c),base='https://sheets.googleapis.com/v4/spreadsheets/'+id,headers={Authorization:'Bearer '+token,'Content-Type':'application/json'},row=S.int(r.sheet_row,2,1000000),values=intakeValues(r);
const readRange=range=>request(base+'/values/'+encodeURIComponent(range)+'?valueRenderOption=UNFORMATTED_VALUE',{headers});
const top=await readRange("'"+intakeTitle+"'!A1:O1");if(!validIntakeHeader(top.values?.[0]))S.fail(503,'Order sheet setup is incomplete');
const range="'"+intakeTitle+"'!A"+row+":O"+row,old=await readRange(range);
if(old.values?.[0]?.some(v=>v!==''&&v!=null)){
 const prior=old.values[0];if(prior[0]!==values[0])S.fail(409,'Order sheet row conflict; contact support');
 // Retry of a successfully written intake must never reset an already verified payment.
 if(values.every((v,i)=>i===13||prior[i]===v)&&typeof prior[13]==='string'&&prior[13])return true;
 S.fail(409,'Existing checkout row differs from submitted details; contact support');
}
const result=await request(base+'/values/'+encodeURIComponent(range)+'?valueInputOption=RAW&includeValuesInResponse=true&responseValueRenderOption=UNFORMATTED_VALUE',{method:'PUT',headers,body:JSON.stringify({range,majorDimension:'ROWS',values:[values]})});
if(result.updatedRows!==1||JSON.stringify(result.updatedData?.values?.[0])!==JSON.stringify(values))S.fail(502,'Order sheet write could not be verified');return true}
function configured(){try{config();return true}catch{return false}}
async function checkIntake(){const {id,c}=config(),token=await access(c),base='https://sheets.googleapis.com/v4/spreadsheets/'+id,headers={Authorization:'Bearer '+token};const result=await request(base+'/values/'+encodeURIComponent("'"+intakeTitle+"'!A1:O1")+'?valueRenderOption=UNFORMATTED_VALUE',{headers});if(!validIntakeHeader(result.values?.[0]))S.fail(503,'Examon Checkout tab headers do not match the required template');return true}
async function testWrite(){const {id,c}=config(),token=await access(c),base='https://sheets.googleapis.com/v4/spreadsheets/'+id,headers={Authorization:'Bearer '+token,'Content-Type':'application/json'},sheetId=crypto.randomInt(1,2147483647),title='Examon Diagnostic '+crypto.randomBytes(6).toString('hex'),marker='WRITE_TEST_'+crypto.randomUUID();let created=false;
try{await request(base+':batchUpdate',{method:'POST',headers,body:JSON.stringify({requests:[{addSheet:{properties:{sheetId,title,gridProperties:{rowCount:5,columnCount:2}}}},{updateCells:{start:{sheetId,rowIndex:0,columnIndex:0},rows:[{values:[cell(marker),cell('NOT AN ORDER')]}],fields:'userEnteredValue'}}]})});created=true;const r=await request(base+'/values/'+encodeURIComponent("'"+title+"'!A1:B1")+'?valueRenderOption=UNFORMATTED_VALUE',{headers});if(r.values?.[0]?.[0]!==marker||r.values?.[0]?.[1]!=='NOT AN ORDER')S.fail(502,'Spreadsheet write readback mismatch')}finally{if(created)await request(base+':batchUpdate',{method:'POST',headers,body:JSON.stringify({requests:[{deleteSheet:{sheetId}}]})})}return {verified:true,cleaned:true}}
module.exports={sync,syncAfterPayment,snapshotVersion,build,cell,saveIntake,configured,intakeValues,intakeHeaders,checkIntake,testWrite,checkoutPaymentStatus,checkoutStatusRequests};
