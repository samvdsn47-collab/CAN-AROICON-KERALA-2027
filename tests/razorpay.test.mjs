import test from 'node:test';
import assert from 'node:assert/strict';
import {createHmac} from 'node:crypto';
import {registrationFee, verifyCheckoutSignature, verifiedPayment, createRazorpayOrder, initialParts, paymentFingerprint} from '../lib/razorpay.js';

const before={...process.env};
const key='rzp_test_example';
const secret='test_secret_for_unit_tests';
process.env.RAZORPAY_KEY_ID=key;
process.env.RAZORPAY_KEY_SECRET=secret;
const record={regId:'AROI27-101',requestId:'123e4567-e89b-12d3-a456-426614174000',category:'pg_resident',tier:'early',accommodation:'fri_and_sat',accompAbove10:1,accompBelow10:0,totalFee:8750,basicData:{email:'a@example.com',phone:'9876543210',collegeRole:'Senior Resident'}};
const time=Date.parse('2026-11-28T12:00:00+05:30');

test('fee includes correct early-bird and Friday rates',()=>assert.equal(registrationFee(record,time),8750));
test('no hotel stay with spot registration',()=>{
  const last=Date.parse('2026-12-31T23:59:00+05:30'),spot=Date.parse('2027-01-01T00:01:00+05:30');
  assert.equal(registrationFee({...record,tier:'regular'},last),2500+4500+1500+1750);
  assert.throws(()=>registrationFee({...record,tier:'spot'},spot),/not provided/);
  assert.throws(()=>registrationFee({...record,tier:'spot',accommodation:'sat_only'},spot),/not provided/);
  assert.equal(registrationFee({...record,tier:'spot',accommodation:'none'},spot),4000+6500);
});
test('order minimum is 100 paise',async()=>await assert.rejects(()=>createRazorpayOrder('registration',initialParts(record),0.5,'x'),/Minimum payment/));
test('signature mismatch is rejected',()=>assert.equal(verifyCheckoutSignature('order_123','pay_123','0'.repeat(64)),false));
test('captured order must match registration and exact amount',async()=>{
  const orderId='order_123',paymentId='pay_123';
  const signature=createHmac('sha256',secret).update(orderId+'|'+paymentId).digest('hex');
  const details={razorpay_order_id:orderId,razorpay_payment_id:paymentId,razorpay_signature:signature};
  const parts=initialParts(record);
  const order={id:orderId,status:'paid',currency:'INR',amount:700000,notes:{kind:'registration',fingerprint:paymentFingerprint('registration',parts)},created_at:1795876200};
  const payment={id:paymentId,order_id:orderId,status:'captured',currency:'INR',amount:700000,created_at:1795876210};
  const oldFetch=globalThis.fetch;
  globalThis.fetch=async url=>({ok:true,json:async()=>String(url).includes('/orders/')?order:payment});
  try{
    const verified=await verifiedPayment(details,'registration',parts,700000);
    assert.equal(verified.status,'PAID');assert.equal(verified.mode,'test');
    await assert.rejects(()=>verifiedPayment(details,'registration',parts,699900),/not captured/);
    payment.status='failed';
    await assert.rejects(()=>verifiedPayment(details,'registration',parts,700000),/not captured/);
  }finally{globalThis.fetch=oldFetch;}
});
process.on('exit',()=>{process.env.RAZORPAY_KEY_ID=before.RAZORPAY_KEY_ID;process.env.RAZORPAY_KEY_SECRET=before.RAZORPAY_KEY_SECRET;});
