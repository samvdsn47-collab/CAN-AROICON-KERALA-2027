import { accessCode } from './rooms.js';
import { initialParts, labelPayment, razorpayReady, verifiedPayment } from '../lib/razorpay.js';
import { sheetPost } from '../lib/recovery.js';

export default async function handler(req,res) {
  res.setHeader('Cache-Control','no-store');
  if(req.method!=='POST')return res.status(405).json({error:'POST required'});
  const url=process.env.GOOGLE_SHEETS_WEBHOOK_URL,secret=process.env.REGISTRATION_SECRET;
  if(!url||!secret||!razorpayReady())return res.status(503).json({error:'Registration payments are not configured.'});
  if(!String(req.headers['content-type']||'').includes('application/json'))return res.status(415).json({error:'JSON required'});
  if(req.headers.origin){try{if(new URL(req.headers.origin).host!==req.headers.host)return res.status(403).json({error:'Invalid origin'});}catch{return res.status(403).json({error:'Invalid origin'});}}
  try{
    const body=typeof req.body==='string'?JSON.parse(req.body):req.body;
    if(!body||JSON.stringify(body).length>22000)return res.status(400).json({error:'Invalid registration request.'});
    const record=body.record,b=record?.basicData;
    // No number yet (new registrations): the Apps Script assigns it while saving. Older pages send a booked number.
    if(record&&!record.regId)record.regId='';
    if(!record||!(record.regId===''?/^[-a-f0-9]{36}$/.test(String(record.requestId||'')):/^AROI27-[A-Za-z0-9_-]{3,80}$/.test(String(record.regId)))||!b||!String(b.fullName||'').trim()||
       !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(String(b.email||''))||!Number.isFinite(record.totalFee)||record.totalFee<1)
      return res.status(400).json({error:'Review the registration details.'});
    const payment=await verifiedPayment(body.payment,'registration',initialParts(record),record.totalFee*100);
    // Already saved for this payment (e.g. by the background check while the page was away): return that registration.
    try{
      const owner=await sheetPost('findPayment',{paymentId:payment.paymentId});
      if(owner.ok&&owner.regId)return res.status(200).json({ok:true,regId:owner.regId,duplicate:true,paymentStatus:'PAID',paymentMode:payment.mode,paymentId:payment.paymentId,orderId:payment.orderId,accessCode:accessCode(owner.regId,secret)});
    }catch{/* older Apps Script without findPayment: carry on as before */}
    const duplicateResponse=await fetch(url,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({secret,action:'checkDuplicate',regId:record.regId,email:b.email,mobile:b.phone}),redirect:'follow',signal:AbortSignal.timeout(20000)});
    const duplicate=await duplicateResponse.json();
    if(duplicate.alreadyRegistered)return res.status(409).json({alreadyRegistered:true,error:'Already registered. Use Registrant Login.'});
    const saved={...record,tailoredData:{...record.tailoredData,preferredRoommateId:'',preferredRoommateLabel:''},payment:{...payment,txnId:payment.paymentId}};
    delete saved.tailoredData.paymentProofUrl;delete saved.tailoredData.paymentProofViewUrl;delete saved.tailoredData.paymentProofViewToken;
    const response=await fetch(url,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({secret,record:saved}),redirect:'follow',signal:AbortSignal.timeout(20000)});
    const result=await response.json();
    if(result.alreadyRegistered)return res.status(409).json({alreadyRegistered:true,error:result.error||'Already registered.'});
    const regId=record.regId||String(result.regId||'');
    if(!response.ok||!result.ok||!/^AROI27-[A-Za-z0-9_-]{3,80}$/.test(regId)||result.regId!==regId)return res.status(502).json({error:result.error||'Payment was captured, but registration save was not confirmed. Retry saving with the same payment; do not pay again.'});
    // Registration number onto the Razorpay payment, done after the reply is sent so it never slows the delegate.
    if(typeof req.waitUntil==='function'){
      req.waitUntil(labelPayment(payment.paymentId,regId));
      req.waitUntil(sheetPost('markPending',{orderId:payment.orderId,status:'saved',regId}).catch(()=>{}));
    }
    return res.status(200).json({ok:true,regId,duplicate:!!result.duplicate,paymentStatus:'PAID',paymentMode:payment.mode,paymentId:payment.paymentId,orderId:payment.orderId,accessCode:accessCode(regId,secret)});
  }catch(error){return res.status(error.status||502).json({error:error.message||'Could not save registration.'});}
}
