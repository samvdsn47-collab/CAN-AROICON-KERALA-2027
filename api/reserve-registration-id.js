export default async function handler(req,res) {
  res.setHeader('Cache-Control','no-store');
  if(req.method!=='POST')return res.status(405).json({error:'POST required'});
  const url=process.env.GOOGLE_SHEETS_WEBHOOK_URL, secret=process.env.REGISTRATION_SECRET;
  if(!url||!secret)return res.status(503).json({error:'Registration database unavailable.'});
  if(req.headers.origin){try{if(new URL(req.headers.origin).host!==req.headers.host)return res.status(403).json({error:'Invalid origin'})}catch{return res.status(403).json({error:'Invalid origin'})}}
  try {
    const body=typeof req.body==='string'?JSON.parse(req.body):req.body;
    const requestId=String(body?.requestId||''),email=String(body?.email||'').trim(),mobile=String(body?.mobile||'').replace(/\D/g,'');
    if(!/^[a-f0-9-]{36}$/.test(requestId)||!/^\S+@\S+\.\S+$/.test(email)||!/^[0-9]{10}$/.test(mobile))return res.status(400).json({error:'Valid registration details are required.'});
    const response=await fetch(url,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({secret,action:'reserveId',requestId,email,mobile}),redirect:'follow',signal:AbortSignal.timeout(20000)});
    const data=await response.json();
    if(!response.ok||!data.ok||!/^AROI27-[1-9]\d{2,}$/.test(data.regId||''))return res.status(data.alreadyRegistered?409:503).json({error:data.error||'Registration numbering is unavailable.',alreadyRegistered:!!data.alreadyRegistered});
    return res.status(200).json({ok:true,regId:data.regId});
  }catch{return res.status(503).json({error:'Registration numbering is unavailable. Please retry.'})}
}
