import { razorpayReady, verifyCheckoutSignature } from '../lib/razorpay.js';

export default async function handler(req,res) {
  res.setHeader('Cache-Control','no-store');
  if(req.method!=='POST')return res.status(405).json({error:'POST required'});
  if(!razorpayReady())return res.status(503).json({error:'Payment gateway is not configured.'});
  if(!String(req.headers['content-type']||'').includes('application/json'))return res.status(415).json({error:'JSON required'});
  try{
    const body=typeof req.body==='string'?JSON.parse(req.body):req.body;
    if(!body||JSON.stringify(body).length>12000)return res.status(400).json({error:'Invalid payment response.'});
    const {razorpay_order_id,razorpay_payment_id,razorpay_signature}=body;
    if(!razorpay_order_id||!razorpay_payment_id||!razorpay_signature)return res.status(400).json({error:'Missing payment details.'});
    if(!verifyCheckoutSignature(razorpay_order_id,razorpay_payment_id,razorpay_signature))return res.status(400).json({error:'Payment signature did not match.'});
    return res.status(200).json({ok:true,signatureValid:true});
  }catch{return res.status(500).json({error:'Could not verify payment signature.'});}
}
