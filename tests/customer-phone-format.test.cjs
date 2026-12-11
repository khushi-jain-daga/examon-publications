'use strict';
const {test}=require('node:test');const assert=require('node:assert/strict');const S=require('../lib/shop.cjs');
const customer={name:'Test reader',email:'reader@example.com',phone:'9999999999',address:'Test address',city:'Test city',state:'Test state',pin:'497229'};
test('Indian phone input canonicalization preserves existing order identities',()=>{assert.equal(S.customer(customer).phone,'9999999999');assert.equal(S.customer({...customer,phone:'+919999999999'}).phone,'9999999999');assert.throws(()=>S.customer({...customer,phone:'1234567890'}));});
