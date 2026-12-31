import { timingSafeEqual } from 'node:crypto';
import { accessCode } from './rooms.js';
import { accompanyingRate, amendmentParts, createRazorpayOrder, currentTier, initialParts, newRoomsClosed, NO_ROOM_MESSAGE, registrationFee, razorpayReady } from '../lib/razorpay.js';
import { sweepPending } from '../lib/recovery.js';

const sameAccess=(id,given,secret)=>{
  const expected=accessCode(id,secret),value=String(given||'').trim().toLowerCase();
  return value.length===expected.length&&timingSafeEqual(Buffer.from(value),Buffer.from(expected));
};
const sheetPost=async(action,body={})=>{
  const response=await fetch(process.env.GOOGLE_SHEETS_WEBHOOK_URL,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({secret:process.env.REGISTRATION_SECRET,action,...body}),redirect:'follow',signal:AbortSignal.timeout(20000)});
  const data=await response.json();
  if(!response.ok||!data.ok)throw Object.assign(new Error(data.error||'Registration database unavailable.'),{status:502});
  return data;
};

export default async function handler(req,res) {
  res.setHeader('Cache-Control','no-store');
  if(req.method!=='POST')return res.status(405).json({error:'POST required'});
  if(!razorpayReady()||!process.env.REGISTRATION_SECRET||!process.env.GOOGLE_SHEETS_WEBHOOK_URL)return res.status(503).json({error:'Payment gateway is not configured.'});
  if(!String(req.headers['content-type']||'').includes('application/json'))return res.status(415).json({error:'JSON required'});
  if(req.headers.origin){try{if(new URL(req.headers.origin).host!==req.headers.host)return res.status(403).json({error:'Invalid origin'});}catch{return res.status(403).json({error:'Invalid origin'});}}
  try {
    const body=typeof req.body==='string'?JSON.parse(req.body):req.body;
    if(!body||JSON.stringify(body).length>10000)return res.status(400).json({error:'Invalid order request.'});
    const kind=String(body.kind||'');
    let parts,fee,receipt;
    if(kind==='registration'){
      const record=body.record;
      fee=registrationFee(record);
      if(!String(record.basicData?.fullName||'').trim()||!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(String(record.basicData?.email||''))||!/^[0-9]{10}$/.test(String(record.basicData?.phone||'').replace(/\D/g,'').slice(-10)))return res.status(400).json({error:'Check the registrant name, email and mobile number.'});
      if(fee!==Number(record.totalFee)||!/^[-a-f0-9]{36}$/.test(String(record.requestId||'')))return res.status(400).json({error:'Registration amount changed. Review your fees.'});
      const duplicate=await sheetPost('checkDuplicate',{email:record.basicData.email,mobile:record.basicData.phone});
      if(duplicate.alreadyRegistered)return res.status(409).json({error:'Already registered. Use Registrant Login.'});
      // New registrations get their number only when the paid registration is saved. Pages opened before
      // that change still carry a number booked in advance; check that booking as before.
      if(record.regId){
        const reservation=await sheetPost('checkReservation',{requestId:record.requestId,regId:record.regId});
        if(!reservation.reserved)return res.status(409).json({error:'Registration number expired. Return to the previous page and retry.'});
      }else record.regId='';
      parts=initialParts(record);receipt=record.regId||('REQ-'+String(record.requestId).slice(0,8));
    }else if(kind==='accompanying'||kind==='stay'){
      const id=String(body.regId||''),amendmentId=String(body.amendmentId||'');
      if(!/^AROI27-[A-Za-z0-9_-]{3,80}$/.test(id)||!/^[-a-f0-9]{36}$/.test(amendmentId)||!sameAccess(id,body.accessCode,process.env.REGISTRATION_SECRET))return res.status(401).json({error:'Please log in again.'});
      const data=await sheetPost('rooms',{regId:id}),record=data.record;
      if(!record||record.regId!==id)return res.status(404).json({error:'Registration not found.'});
      if((record.amendments||[]).some(a=>a.id===amendmentId))return res.status(409).json({error:'This registration update was already saved.'});
      if(kind==='accompanying'){
        const count=Number(body.addAbove);
        if(!Number.isInteger(count)||count<1||count>10||!['pg_resident','delegate'].includes(record.category))return res.status(400).json({error:'Invalid accompanying person count.'});
        fee=count*(accompanyingRate[currentTier()]+(record.accommodation==='fri_and_sat'?1750:0));
      }else{
        if(!['none','sat_only'].includes(record.accommodation)||body.expectedAccommodation!==record.accommodation||body.target!=='fri_and_sat')return res.status(400).json({error:'Choose an additional Friday stay.'});
        if(record.accommodation==='none'&&newRoomsClosed())return res.status(409).json({error:NO_ROOM_MESSAGE});
        if(data.partnerId)return res.status(409).json({error:'A room partner is already assigned. Contact the organisers.'});
        fee=(record.category==='pg_resident'?1500:1750)+1750*(Number(record.accompAbove10)||0);
      }
      parts=amendmentParts(kind,id,amendmentId,fee);receipt=id+'-'+amendmentId.slice(0,8);
    }else return res.status(400).json({error:'Invalid order type.'});
    const order=await createRazorpayOrder(kind,parts,fee,receipt);
    if(kind==='registration'){
      // Keep the form so the registration can still be saved if the phone loses the page after paying.
      try{await sheetPost('stashPending',{orderId:order.order_id,record:body.record});}catch{/* payment still works; the browser saves as before */}
      // Background safety net: save any earlier paid orders whose browser never came back.
      if(typeof req.waitUntil==='function')req.waitUntil(sweepPending(req.waitUntil));
    }
    return res.status(200).json(order);
  }catch(error){return res.status(error.status||500).json({error:error.message||'Could not create order.'});}
}
