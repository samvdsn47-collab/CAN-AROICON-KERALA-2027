import { createHash, createHmac, timingSafeEqual } from 'node:crypto';

// Keys pasted into a hosting dashboard often carry a stray space or line break; Razorpay then answers 401.
const keyId = () => String(process.env.RAZORPAY_KEY_ID || "").trim();
const keySecret = () => String(process.env.RAZORPAY_KEY_SECRET || "").trim();

export function razorpayReady() {
  return Boolean(keyId() && keySecret());
}

function authHeader() {
  return 'Basic ' + Buffer.from(keyId() + ':' + keySecret()).toString('base64');
}

export async function razorpayRequest(path, options={}) {
  if (!razorpayReady()) throw Object.assign(new Error('Razorpay is not configured.'), {status:503});
  const response=await fetch('https://api.razorpay.com/v1'+path,{
    method:options.method||'GET',
    headers:{Authorization:authHeader(),'Content-Type':'application/json'},
    body:options.body?JSON.stringify(options.body):undefined,
    signal:AbortSignal.timeout(15000),
  });
  const data=await response.json().catch(()=>({}));
  if(!response.ok)throw Object.assign(new Error(response.status===401?'Razorpay credentials were rejected.':'Razorpay could not process this request.'),{status:response.status===401?401:502});
  return data;
}

// After a registration is saved, write its number onto the Razorpay payment so organisers can find it
// in the Razorpay dashboard. Keeps the payment's existing notes and adds the number. Runs in the
// background after the delegate has their reply; gives up after 8 seconds and never fails a registration.
export async function labelPayment(paymentId,regId) {
  if(!/^pay_[A-Za-z0-9]+$/.test(String(paymentId||''))||!regId)return false;
  try {
    const path='/payments/'+encodeURIComponent(paymentId);
    await Promise.race([
      (async()=>{
        const current=await razorpayRequest(path);
        const notes=current&&current.notes&&typeof current.notes==='object'&&!Array.isArray(current.notes)?current.notes:{};
        await razorpayRequest(path,{method:'PATCH',body:{notes:{...notes,registration_id:String(regId)}}});
      })(),
      new Promise((_,reject)=>setTimeout(()=>reject(new Error('slow')),8000)),
    ]);
    return true;
  } catch { return false; }
}

export const currentTier=(now=Date.now())=>now<Date.parse('2026-12-07T00:01:00+05:30')?'early':now<Date.parse('2027-01-01T00:01:00+05:30')?'regular':'spot';
// From spot registration on (1 January 2027) hotel nights cannot be booked online: spot registrations
// have no stay, and Friday extensions are arranged by the organisers through the WhatsApp accommodation group.
export const newRoomsClosed=(now=Date.now())=>currentTier(now)==='spot';
export const NO_ROOM_MESSAGE='Hotel nights can no longer be added on the website. If you have already booked accommodation, please ask for Friday night in the WhatsApp accommodation group.';
export const accompanyingRate={early:3500,regular:4500,spot:6500};

export function registrationFee(record,now=Date.now()) {
  if(now>=Date.parse('2027-01-08T00:00:00+05:30'))throw Object.assign(new Error('Registration closed on 7 January 2027.'),{status:409});
  // New registrations have no number until they are paid and saved (regId ''); older pages send a booked number.
  if(!record||!(String(record.regId||'')===''||/^AROI27-[A-Za-z0-9_-]{3,80}$/.test(String(record.regId)))||!['pg_resident','delegate'].includes(record.category)||
     !['none','sat_only','fri_and_sat'].includes(record.accommodation)||record.tier!==currentTier(now))throw Object.assign(new Error('Review the registration tier and stay selection.'),{status:400});
  if(newRoomsClosed(now)&&record.accommodation!=='none')throw Object.assign(new Error('Hotel accommodation is not provided with spot registration. Go back and review your registration.'),{status:409});
  const role=String(record.basicData?.collegeRole||'');
  if((record.category==='pg_resident')!==['PG Resident','Senior Resident'].includes(role))throw Object.assign(new Error('Registration category does not match designation.'),{status:400});
  const adults=Number(record.accompAbove10)||0,children=Number(record.accompBelow10)||0;
  if(!Number.isInteger(adults)||adults<0||adults>10||!Number.isInteger(children)||children<0||children>10)throw Object.assign(new Error('Invalid accompanying person count.'),{status:400});
  const base=record.category==='pg_resident'?{early:2000,regular:2500,spot:4000}[record.tier]:{early:3500,regular:4500,spot:6500}[record.tier];
  const friday=record.accommodation==='fri_and_sat'?(record.category==='pg_resident'?1500:1750)+adults*1750:0;
  return base+adults*accompanyingRate[record.tier]+friday;
}

export function paymentFingerprint(kind,parts) {
  return createHash('sha256').update(JSON.stringify({kind,...parts})).digest('hex');
}
export function initialParts(record) {
  return {regId:record.regId,requestId:record.requestId,email:String(record.basicData?.email||'').trim().toLowerCase(),
    mobile:String(record.basicData?.phone||'').replace(/\D/g,'').slice(-10),category:record.category,tier:record.tier,
    accommodation:record.accommodation,accompAbove10:Number(record.accompAbove10)||0,totalFee:Number(record.totalFee)};
}
export function amendmentParts(kind,id,amendmentId,fee) {
  return {regId:id,amendmentId,fee:Number(fee)};
}
export function verifyCheckoutSignature(orderId,paymentId,signature) {
  if(!razorpayReady()||!/^order_[A-Za-z0-9]+$/.test(String(orderId||''))||!/^pay_[A-Za-z0-9]+$/.test(String(paymentId||''))||!/^[a-f0-9]{64}$/i.test(String(signature||'')))return false;
  const expected=createHmac('sha256',keySecret()).update(orderId+'|'+paymentId).digest('hex');
  return timingSafeEqual(Buffer.from(signature.toLowerCase(),'hex'),Buffer.from(expected,'hex'));
}
export async function verifiedPayment(details,kind,parts,expectedPaise) {
  const orderId=String(details?.razorpay_order_id||''),paymentId=String(details?.razorpay_payment_id||''),signature=String(details?.razorpay_signature||'');
  if(!verifyCheckoutSignature(orderId,paymentId,signature))throw Object.assign(new Error('Payment signature did not match.'),{status:400});
  const [order,payment]=await Promise.all([
    razorpayRequest('/orders/'+encodeURIComponent(orderId)),
    razorpayRequest('/payments/'+encodeURIComponent(paymentId)),
  ]);
  if(order.id!==orderId||payment.id!==paymentId||payment.order_id!==orderId||order.status!=='paid'||payment.status!=='captured'||
     order.currency!=='INR'||payment.currency!=='INR'||order.amount!==expectedPaise||payment.amount!==expectedPaise||
     order.notes?.kind!==kind||order.notes?.fingerprint!==paymentFingerprint(kind,parts))
    throw Object.assign(new Error('Payment is not captured for this registration and amount.'),{status:409});
  return {method:'Razorpay',status:'PAID',mode:keyId().startsWith('rzp_live_')?'live':'test',orderId,paymentId,amountPaise:payment.amount,currency:'INR',capturedAt:payment.created_at?new Date(payment.created_at*1000).toISOString():'',orderCreatedAt:order.created_at?new Date(order.created_at*1000).toISOString():''};
}

export async function createRazorpayOrder(kind,parts,amountRupees,receipt) {
  const amount=Math.round(Number(amountRupees)*100);
  if(!Number.isSafeInteger(amount)||amount<100)throw Object.assign(new Error('Minimum payment is ₹1.'),{status:400});
  const order=await razorpayRequest('/orders',{method:'POST',body:{amount,currency:'INR',receipt,notes:{kind,fingerprint:paymentFingerprint(kind,parts)},partial_payment:false}});
  if(!order.id||order.amount!==amount||order.currency!=='INR')throw Object.assign(new Error('Razorpay returned an invalid order.'),{status:502});
  return {order_id:order.id,amount:order.amount,currency:order.currency,key_id:keyId()};
}
