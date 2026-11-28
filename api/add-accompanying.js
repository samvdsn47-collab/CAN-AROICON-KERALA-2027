import { accessCode } from './rooms.js';
import { timingSafeEqual } from 'node:crypto';
import { accompanyingRate, amendmentParts, currentTier, razorpayRequest, verifiedPayment } from '../lib/razorpay.js';


export default async function handler(req,res) {
  res.setHeader('Cache-Control','no-store');
  if(req.method!=='POST')return res.status(405).json({error:'POST required'});
  const secret=process.env.REGISTRATION_SECRET, url=process.env.GOOGLE_SHEETS_WEBHOOK_URL;
  if(!secret||!url)return res.status(503).json({error:'Registration database unavailable.'});
  if(!String(req.headers['content-type']||'').includes('application/json'))return res.status(415).json({error:'JSON required'});
  if(req.headers.origin){try{if(new URL(req.headers.origin).host!==req.headers.host)return res.status(403).json({error:'Invalid origin'})}catch{return res.status(403).json({error:'Invalid origin'})}}
  try {
    const body=typeof req.body==='string'?JSON.parse(req.body):req.body;
    if(!body||JSON.stringify(body).length>2200000)throw new Error('Invalid request.');
    const id=String(body.regId||''), given=String(body.accessCode||'').trim().toLowerCase();
    if(!/^AROI27-[A-Za-z0-9_-]{3,80}$/.test(id)||!/^[-a-f0-9]{36}$/.test(body.amendmentId||''))throw new Error('Invalid registration.');
    const expected=accessCode(id,secret);
    if(given.length!==expected.length||!timingSafeEqual(Buffer.from(given),Buffer.from(expected)))return res.status(401).json({error:'Please log in again.'});
    const addAbove=Number(body.addAbove),addBelow=Number(body.addBelow);
    const names=Array.isArray(body.names)?body.names.map(x=>String(x||'').trim()):[];
    if(names.length && (names.length!==addAbove||names.some(x=>!x||x.length>200)))throw new Error('Enter the name of each accompanying person.');
    if(!Number.isInteger(addAbove)||!Number.isInteger(addBelow)||addAbove<0||addBelow<0||addAbove>10||addBelow>10||addAbove+addBelow===0)throw new Error('Choose accompanying people to add.');
    const read=await fetch(url,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({secret,action:'rooms',regId:id}),redirect:'follow',signal:AbortSignal.timeout(20000)});
    const data=await read.json();
    if(!read.ok||!data.ok||data.record?.regId!==id)return res.status(502).json({error:'Could not load your registration. Please retry.'});
    const record=data.record;
    const previous=(record.amendments||[]).find(a=>a.id===body.amendmentId);
    if(previous)return res.status(200).json({ok:true,record,additionalFee:previous.fee,duplicate:true});
    if(!['pg_resident','delegate'].includes(record.category)||!accompanyingRate[record.tier])return res.status(409).json({error:'This registration cannot add accompanying people.'});
    const oldAbove=Number(record.accompAbove10)||0,oldBelow=Number(record.accompBelow10)||0;
    if(oldAbove!==Number(body.expectedAbove)||oldBelow!==Number(body.expectedBelow))return res.status(409).json({error:'Your registration changed. Log in again and retry.'});
    const order=await razorpayRequest('/orders/'+encodeURIComponent(String(body.payment?.razorpay_order_id||'')));
    const orderTime=Number(order.created_at)*1000;
    if(!Number.isFinite(orderTime)||orderTime<=0)return res.status(400).json({error:'Invalid payment order.'});
    const additionalFee=addAbove*(accompanyingRate[currentTier(orderTime)]+(record.accommodation==='fri_and_sat'?1750:0));
    const payment=await verifiedPayment(body.payment,'accompanying',amendmentParts('accompanying',id,body.amendmentId,additionalFee),additionalFee*100);
    const response=await fetch(url,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({secret,action:'addAccompanying',regId:id,amendmentId:body.amendmentId,addAbove,addBelow,names,expectedAbove:oldAbove,expectedBelow:oldBelow,payment}),redirect:'follow',signal:AbortSignal.timeout(20000)});
    const result=await response.json();
    if(!response.ok||!result.ok)return res.status(409).json({error:result.error||'Could not save accompanying people. Please retry.'});
    return res.status(200).json({ok:true,record:result.record,additionalFee:result.additionalFee});
  }catch(error){return res.status(error?.status||400).json({error:error?.message||'Could not add accompanying people.'})}
}
