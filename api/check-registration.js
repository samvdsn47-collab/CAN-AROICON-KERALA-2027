export default async function handler(req,res) {
  res.setHeader('Cache-Control','no-store');
  if(req.method!=='POST')return res.status(405).json({error:'POST required'});
  const secret=process.env.REGISTRATION_SECRET,url=process.env.GOOGLE_SHEETS_WEBHOOK_URL;
  if(!secret||!url)return res.status(503).json({error:'Registration database unavailable.'});
  if(!String(req.headers['content-type']||'').includes('application/json'))return res.status(415).json({error:'JSON required'});
  if(req.headers.origin){try{if(new URL(req.headers.origin).host!==req.headers.host)return res.status(403).json({error:'Invalid origin'})}catch{return res.status(403).json({error:'Invalid origin'})}}
  const email=String(req.body?.email||'').trim().toLowerCase(),mobile=String(req.body?.mobile||'').replace(/\D/g,'');
  if(!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)||email.length>254||!/^\d{10}$/.test(mobile))return res.status(400).json({error:'Enter your email and 10-digit mobile number.'});
  try{
    const response=await fetch(url,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({secret,action:'checkDuplicate',email,mobile}),redirect:'follow',signal:AbortSignal.timeout(20000)});
    const data=await response.json();
    if(!response.ok)throw new Error();
    if(data.ok)return res.status(200).json({ok:true,alreadyRegistered:!!data.alreadyRegistered});
    const fallback=await fetch(url,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({secret,action:'login',email,mobile}),redirect:'follow',signal:AbortSignal.timeout(20000)});
    const login=await fallback.json();
    if(!fallback.ok)throw new Error();
    return res.status(200).json({ok:true,alreadyRegistered:!!login.ok});
  }catch{return res.status(502).json({error:'Could not check the registration database. Please retry.'})}
}
