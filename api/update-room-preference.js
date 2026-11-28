import { accessCode } from './rooms.js';
import { timingSafeEqual } from 'node:crypto';
export default async function handler(req,res) {
  res.setHeader('Cache-Control','no-store');
  if(req.method!=='POST')return res.status(405).json({error:'POST required'});
  const url=process.env.GOOGLE_SHEETS_WEBHOOK_URL, secret=process.env.REGISTRATION_SECRET;
  if(!url||!secret)return res.status(503).json({error:'Registration database unavailable.'});
  if(req.headers.origin){try{if(new URL(req.headers.origin).host!==req.headers.host)return res.status(403).json({error:'Invalid origin'})}catch{return res.status(403).json({error:'Invalid origin'})}}
  try {
    const body=typeof req.body==='string'?JSON.parse(req.body):req.body;
    if(!body||JSON.stringify(body).length>1500)return res.status(400).json({error:'Invalid request.'});
    const id=String(body.regId||''),given=String(body.accessCode||'').trim().toLowerCase();
    if(!/^AROI27-[A-Za-z0-9_-]{3,80}$/.test(id))return res.status(400).json({error:'Invalid registration ID.'});
    const expected=accessCode(id,secret);
    if(given.length!==expected.length||!timingSafeEqual(Buffer.from(given),Buffer.from(expected)))return res.status(401).json({error:'Please log in again.'});
    const name=String(body.name||'').trim(),college=String(body.college||'').trim();
    if(name.length>200||college.length>200||(name&&!college))return res.status(400).json({error:'Enter both the preferred partner name and college or hospital.'});
    const response=await fetch(url,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({secret,action:'updatePreference',regId:id,name,college}),redirect:'follow',signal:AbortSignal.timeout(20000)});
    const data=await response.json();
    if(!response.ok||!data.ok)return res.status(409).json({error:data.error||'Could not save your preference.'});
    return res.status(200).json(data);
  }catch{return res.status(503).json({error:'Could not reach the registration database. Please retry.'})}
}
