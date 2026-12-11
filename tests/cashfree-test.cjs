'use strict';
const {test}=require('node:test');const assert=require('node:assert/strict');const S=require('../lib/shop.cjs');const T=require('../lib/cashfree-test.cjs');
const id='EPT-'+'a'.repeat(32);
test('diagnostic references cannot target book orders',()=>{assert.equal(T.testId(id),id);assert.throws(()=>T.testId('EP-'+'a'.repeat(32)))});
test('diagnostic order identity and amount',()=>{assert.equal(T.validate({order_id:id,order_amount:1,order_currency:'INR'},id).order_id,id);assert.throws(()=>T.validate({order_id:id,order_amount:2,order_currency:'INR'},id));assert.throws(()=>T.validate({order_id:id,order_amount:1,order_currency:'USD'},id))});
test('gateway test blocked outside sandbox',async()=>{const prev=process.env.CASHFREE_ENV;process.env.CASHFREE_ENV='production';try{await assert.rejects(T.create(),/unavailable/);await assert.rejects(T.status(id),/unavailable/)}finally{if(prev===undefined)delete process.env.CASHFREE_ENV;else process.env.CASHFREE_ENV=prev}});
