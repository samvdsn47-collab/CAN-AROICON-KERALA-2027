export default async function handler(req,res) {
  res.setHeader('Cache-Control','no-store');
  if(req.method!=='GET')return res.status(405).json({error:'GET required'});
  const url=process.env.GOOGLE_SHEETS_WEBHOOK_URL, secret=process.env.REGISTRATION_SECRET;
  if(!url||!secret)return res.status(503).json({error:'Registration database unavailable.'});
  try {
    const response=await fetch(url,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({secret,action:'capabilities'}),redirect:'follow',signal:AbortSignal.timeout(20000)});
    const data=await response.json();
    if(!response.ok||!data.ok||Number(data.version)<4||!data.razorpayPayments||!data.sequenceIds||!data.preferenceEdits||!data.accompanyingNames)return res.status(503).json({ready:false});
    return res.status(200).json({ready:true,version:data.version,emailTicket:!!data.emailTicket,cancellationRequests:!!data.cancellationRequests});
  }catch{return res.status(503).json({ready:false})}
}
