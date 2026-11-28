import { accessCode } from './rooms.js';
import { put } from '@vercel/blob';
import { createHmac } from 'node:crypto';
// Registration receiver bridge. Google credentials must never reach the browser.
export default async function handler(req, res) {
  res.setHeader('Cache-Control', 'no-store');
  if (req.method !== 'POST') {
    res.setHeader('Allow', 'POST');
    return res.status(405).json({ error: 'Method not allowed' });
  }
  const url = process.env.GOOGLE_SHEETS_WEBHOOK_URL;
  const secret = process.env.REGISTRATION_SECRET;
  if (!url || !/^https:\/\/script\.google\.com\/macros\/s\/[\w-]+\/exec$/.test(url) || !secret) {
    return res.status(503).json({ error: 'The organizer has not finished connecting Google Sheets.' });
  }
  if (!String(req.headers['content-type'] || '').includes('application/json')) {
    return res.status(415).json({ error: 'JSON required' });
  }
  const origin = req.headers.origin;
  if (origin) {
    try {
      if (new URL(origin).host !== req.headers.host) return res.status(403).json({ error: 'Invalid origin' });
    } catch { return res.status(403).json({ error: 'Invalid origin' }); }
  }
  let record;
  let proof;
  try {
    const body = typeof req.body === 'string' ? JSON.parse(req.body) : req.body;
    record = body?.record;
    proof = body?.proof;
    if (!record || JSON.stringify(body).length > 2200000) throw new Error();
    const b = record.basicData;
    if (!/^AROI27-[A-Za-z0-9_-]{3,80}$/.test(record.regId || '') ||
        !b || typeof b.fullName !== 'string' || !b.fullName.trim() || b.fullName.length > 200 ||
        typeof b.email !== 'string' || b.email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(b.email) ||
        !Number.isFinite(record.totalFee) || record.totalFee < 0) throw new Error();
    if (record.totalFee > 0 && (!proof || !['image/jpeg', 'image/png', 'image/webp'].includes(proof.mime) || typeof proof.base64 !== 'string' || proof.base64.length > 2000000 || !/^[A-Za-z0-9+/]+={0,2}$/.test(proof.base64))) throw new Error();
    if (record.totalFee === 0 && proof) throw new Error();
    record = { ...record, tailoredData: { ...record.tailoredData, preferredRoommateId: '', preferredRoommateLabel: '' }, payment: { method: record.totalFee > 0 ? 'Bank transfer screenshot' : 'No payment required', txnId: '', status: record.totalFee > 0 ? 'PROOF_SUBMITTED' : 'NO_PAYMENT_REQUIRED' } };
  } catch {
    return res.status(400).json({ error: 'Enter a valid name and email address before submitting.' });
  }
  try {
    const checkResponse=await fetch(url,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({secret,action:'checkDuplicate',regId:record.regId,email:record.basicData.email,mobile:record.basicData.phone}),redirect:'follow',signal:AbortSignal.timeout(20000)});
    const checkResult=await checkResponse.json();
    if(checkResponse.ok&&checkResult.ok&&checkResult.alreadyRegistered)return res.status(409).json({alreadyRegistered:true,error:'This email and mobile number are already registered. Use Registrant Login to view your pass.'});
    if (record.totalFee > 0) {
      const bytes = Buffer.from(proof.base64, 'base64');
      if (bytes.length < 100 || bytes.length > 1500000) return res.status(400).json({ error: 'Screenshot must be 1.5 MB or smaller.' });
      const jpeg = proof.mime === 'image/jpeg' && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff;
      const png = proof.mime === 'image/png' && bytes.subarray(0, 8).equals(Buffer.from([137,80,78,71,13,10,26,10]));
      const webp = proof.mime === 'image/webp' && bytes.toString('ascii', 0, 4) === 'RIFF' && bytes.toString('ascii', 8, 12) === 'WEBP';
      if (!jpeg && !png && !webp) return res.status(400).json({ error: 'Choose a valid JPG, PNG or WebP screenshot.' });
      const ext = jpeg ? 'jpg' : png ? 'png' : 'webp';
      const blob = await put('payment-proofs/' + record.regId + '.' + ext, bytes, {
        access: 'private', contentType: proof.mime, allowOverwrite: true,
      });
      record.tailoredData.paymentProofUrl = blob.url;
      record.tailoredData.paymentProofExt = ext;
      record.tailoredData.paymentProofViewToken = createHmac('sha256', secret).update('proof-v1:' + record.regId).digest('hex');
      record.tailoredData.paymentProofViewUrl = 'https://can-kerala-aroicon-2027.vercel.app/api/payment-proof?regId=' + encodeURIComponent(record.regId) + '&ext=' + ext + '&token=' + record.tailoredData.paymentProofViewToken;
    }
    const response = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ secret, record }),
      redirect: 'follow',
      signal: AbortSignal.timeout(20000),
    });
    const result = await response.json();
    if (result.alreadyRegistered) return res.status(409).json({ alreadyRegistered: true, error: result.error || 'Already registered. Use Registrant Login to view your pass.' });
    if (!response.ok || result.ok !== true || result.regId !== record.regId) {
      return res.status(502).json({ error: 'Google Sheets did not confirm the save. Check the connection settings and retry.' });
    }
    return res.status(200).json({ ok: true, regId: record.regId, duplicate: !!result.duplicate, paymentStatus: record.payment.status, proofUrl: record.tailoredData.paymentProofUrl || '', proofViewUrl: record.tailoredData.paymentProofViewUrl || '', accessCode: accessCode(record.regId, secret) });
  } catch {
    return res.status(502).json({ error: 'Could not confirm the Google Sheets save. Retry with the same registration.' });
  }
}
