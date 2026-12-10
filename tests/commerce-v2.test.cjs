'use strict';
const {test}=require('node:test');const assert=require('node:assert/strict');const S=require('../lib/shop.cjs');const G=require('../lib/sheets.cjs');
test('customer-entered formula strings are literal',()=>assert.deepEqual(G.cell('=IMPORTXML("https://example.com","//a")'),{userEnteredValue:{stringValue:'=IMPORTXML("https://example.com","//a")'}}));
test('order export excludes private hashes and payment secrets',()=>{const t=G.build([{id:'a',access_hash:'PRIVATE',request_hash:'SECRET',customer:{name:'Reader'},lines:[{id:'1',title:'Book',qty:2,unit_paise:10000}]}],[]);assert.equal(t['Examon Order Items'][1][5],200);assert(!JSON.stringify(t).includes('PRIVATE'));assert(!JSON.stringify(t).includes('SECRET'))});
