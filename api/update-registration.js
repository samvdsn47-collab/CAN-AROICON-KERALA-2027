import { accessCode } from './rooms.js';
import { put } from '@vercel/blob';
import { createHmac, timingSafeEqual } from 'node:crypto';

const BASE='https://can-kerala-aroicon-2027.vercel.app';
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
    if(!['addStay','updateDetails'].includes(body.action))return res.status(400).json({error:'Invalid update.'});
    const capabilityResponse=await fetch(url,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({secret,action:'capabilities'}),redirect:'follow',signal:AbortSignal.timeout(20000)});
    const capabilities=await capabilityResponse.json();
    if(!capabilities.ok||Number(capabilities.version)<3)return res.status(503).json({error:'Registration updates are being prepared. Please retry later.'});
    let payload={secret,action:body.action,regId:id};
    if(body.action==='updateDetails') {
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
      let proofInfo={};
      if(fee>0){
        const proof=body.proof||{};
        if(!['image/jpeg','image/png','image/webp'].includes(proof.mime)||typeof proof.base64!=='string'||proof.base64.length>2000000||!/^[A-Za-z0-9+/]+={0,2}$/.test(proof.base64))return res.status(400).json({error:'Upload a JPG, PNG or WebP screenshot of the additional payment.'});
        const bytes=Buffer.from(proof.base64,'base64');
        if(bytes.length<100||bytes.length>1500000)return res.status(400).json({error:'Screenshot must be 1.5 MB or smaller.'});
        const jpeg=proof.mime==='image/jpeg'&&bytes[0]===0xff&&bytes[1]===0xd8&&bytes[2]===0xff;
        const png=proof.mime==='image/png'&&bytes.subarray(0,8).equals(Buffer.from([137,80,78,71,13,10,26,10]));
        const webp=proof.mime==='image/webp'&&bytes.toString('ascii',0,4)==='RIFF'&&bytes.toString('ascii',8,12)==='WEBP';
        if(!jpeg&&!png&&!webp)return res.status(400).json({error:'Choose a valid screenshot.'});
        const ext=jpeg?'jpg':png?'png':'webp';
        const blob=await put('payment-proofs/'+id+'-accompanying-'+amendmentId+'.'+ext,bytes,{access:'private',contentType:proof.mime,allowOverwrite:true});
        const token=createHmac('sha256',secret).update('proof-accompanying-v1:'+id+':'+amendmentId).digest('hex');
        proofInfo={url:blob.url,ext,viewUrl:BASE+'/api/payment-proof?regId='+encodeURIComponent(id)+'&ext='+ext+'&amendmentId='+encodeURIComponent(amendmentId)+'&token='+token};
      }
      payload={...payload,amendmentId,target:body.target,expectedAccommodation:body.expectedAccommodation,proof:proofInfo};
    }
    const response=await fetch(url,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(payload),redirect:'follow',signal:AbortSignal.timeout(20000)});
    const result=await response.json();
    if(!response.ok||!result.ok)return res.status(409).json({error:result.error||'Could not update your registration.'});
    return res.status(200).json(result);
  }catch(error){return res.status(503).json({error:error?.message||'Could not reach the registration database.'});}
}
