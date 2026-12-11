'use strict';
const {test}=require('node:test');const assert=require('node:assert/strict');const {sameQuote}=require('../lib/checkout-intake.cjs');
const q={lines:[{id:'1',title:'Mechanical',qty:1,unit_paise:46000,grams:500}],subtotal_paise:46000,shipping_paise:4900,discount_paise:0,total_paise:50900,policy_version:'2026-12-11-review-3'};
test('accept equivalent JSONB line objects with reordered keys',()=>assert(sameQuote(q,{...q,lines:[{qty:1,grams:500,id:'1',unit_paise:46000,title:'Mechanical'}],payment_environment:'production'})));
test('reject changed quantity, price, weight, title, ID, shipping, policy or missing lines',()=>{for(const [k,v] of Object.entries({qty:2,unit_paise:1,grams:600,title:'Civil',id:'2'}))assert(!sameQuote(q,{...q,lines:[{...q.lines[0],[k]:v}]}));for(const k of ['subtotal_paise','shipping_paise','discount_paise','total_paise','policy_version'])assert(!sameQuote(q,{...q,[k]:null}));assert(!sameQuote(q,{...q,lines:[]}));assert(!sameQuote(q,null));});
