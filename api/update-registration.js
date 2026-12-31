import { accessCode } from './rooms.js';
import { timingSafeEqual } from 'node:crypto';
import { amendmentParts, newRoomsClosed, NO_ROOM_MESSAGE, verifiedPayment } from '../lib/razorpay.js';

const validId=id=>/^AROI27-[A-Za-z0-9_-]{3,80}$/.test(id);

export default async function handler(req,res) {
  res.setHeader('Cache-Control','no-store');
  if(req.method!=='POST')return res.status(405).json({error:'POST required'});
  const secret=process.env.REGISTRATION_SECRET,url=process.env.GOOGLE_SHEETS_WEBHOOK_URL;
  if(!secret||!url)return res.status(503).json({error:'Registration database unavailable.'});
  if(!String(req.headers['content-type']||'').includes('application/json'))return res.status(415).json({error:'JSON required'});
  if(req.headers.origin){try{if(new URL(req.headers.origin).host!==req.headers.host)return res.status(403).json({error:'Invalid origin'});}catch{return res.status(403).json({error:'Invalid origin'});}}
  try {
    const body=typeof req.body==='string'?JSON.parse(req.body):req.body;
    if(!body||JSON.stringify(body).length>2200000)return res.status(400).json({error:'Invalid request.'});
    const id=String(body.regId||''),given=String(body.accessCode||'').trim().toLowerCase();
    if(!validId(id))return res.status(400).json({error:'Invalid registration ID.'});
    const expected=accessCode(id,secret);
    if(given.length!==expected.length||!timingSafeEqual(Buffer.from(given),Buffer.from(expected)))return res.status(401).json({error:'Please log in again.'});
    if(!['addStay','updateDetails','requestCancellation','withdrawCancellation'].includes(body.action))return res.status(400).json({error:'Invalid update.'});
    const capabilityResponse=await fetch(url,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({secret,action:'capabilities'}),redirect:'follow',signal:AbortSignal.timeout(20000)});
    const capabilities=await capabilityResponse.json();
    if(!capabilities.ok||Number(capabilities.version)<3)return res.status(503).json({error:'Registration updates are being prepared. Please retry later.'});
    let payload={secret,action:body.action,regId:id};
    if(body.action==='requestCancellation'||body.action==='withdrawCancellation') {
      // Older Apps Script versions don't know this action, so never forward it to them.
      if(!capabilities.cancellationRequests)return res.status(503).json({error:'Cancellation requests are not available here yet. Please email keralaaroi@gmail.com.'});
      if(body.action==='requestCancellation') {
        const reason=typeof body.reason==='string'?body.reason.trim():'';
        if(!reason||reason.length>500)return res.status(400).json({error:'Enter a short reason (up to 500 characters).'});
        payload.reason=reason;
      }
    } else if(body.action==='updateDetails') {
      const fields=body.fields||{};
      const allowed=['fullName','college','collegeRole','state','district'];
      const clean={};
      for(const key of allowed){if(typeof fields[key]!=='string'||fields[key].length>200)return res.status(400).json({error:'Check your details.'});clean[key]=fields[key].trim();}
      const names=fields.accompanyingNames;
      if(!Array.isArray(names)||names.length>20||names.some(x=>typeof x!=='string'||!x.trim()||x.length>200))return res.status(400).json({error:'Check accompanying person names.'});
      payload.fields={...clean,accompanyingNames:names.map(x=>x.trim())};
    } else {
      const amendmentId=String(body.amendmentId||'');
      if(!/^[a-f0-9-]{36}$/.test(amendmentId)||!['sat_only','fri_and_sat'].includes(body.target)||!['none','sat_only'].includes(body.expectedAccommodation))return res.status(400).json({error:'Invalid stay update.'});
      const lookup=await fetch(url,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({secret,action:'rooms',regId:id}),redirect:'follow',signal:AbortSignal.timeout(20000)});
      const current=await lookup.json();
      if(!current.ok||current.record?.regId!==id)return res.status(502).json({error:'Could not load your registration.'});
      const record=current.record;
      const previous=(record.amendments||[]).find(a=>a.id===amendmentId);
      if(previous?.type==='stay')return res.status(200).json({ok:true,record,additionalFee:previous.fee,duplicate:true});
      if(record.accommodation!==body.expectedAccommodation)return res.status(409).json({error:'Your stay changed. Log in again and retry.'});
      if(body.target===record.accommodation)return res.status(400).json({error:'Choose an additional stay date.'});
      const fee=body.target==='fri_and_sat'?(record.category==='pg_resident'?1500:1750)+1750*(Number(record.accompAbove10)||0):0;
      const payment=fee>0?await verifiedPayment(body.payment,'stay',amendmentParts('stay',id,amendmentId,fee),fee*100):{method:'No payment required',status:'NO_PAYMENT_REQUIRED',amountPaise:0};
      // A payment started before hotel bookings closed is still honoured.
      if(record.accommodation==='none'&&newRoomsClosed(Date.parse(payment.orderCreatedAt||'')||Date.now()))return res.status(409).json({error:NO_ROOM_MESSAGE});
      payload={...payload,amendmentId,target:body.target,expectedAccommodation:body.expectedAccommodation,payment};
    }
    const response=await fetch(url,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(payload),redirect:'follow',signal:AbortSignal.timeout(20000)});
    const result=await response.json();
    if(!response.ok||!result.ok)return res.status(409).json({error:result.error||'Could not update your registration.'});
    return res.status(200).json(result);
  }catch(error){return res.status(error?.status||503).json({error:error?.message||'Could not reach the registration database.'});}
}
