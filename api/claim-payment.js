import { accessCode } from './rooms.js';
import { razorpayReady } from '../lib/razorpay.js';
import { claimPayment } from '../lib/recovery.js';

// "Already paid but didn't get your pass?" — the delegate fills the form again; we look for their earlier
// captured payment (same email or mobile, same amount, not attached to any registration) and save it.
// No new payment is taken.
export default async function handler(req, res) {
  res.setHeader('Cache-Control', 'no-store');
  if (req.method !== 'POST') return res.status(405).json({ error: 'POST required' });
  const secret = process.env.REGISTRATION_SECRET;
  if (!secret || !process.env.GOOGLE_SHEETS_WEBHOOK_URL || !razorpayReady()) return res.status(503).json({ error: 'Unavailable.' });
  if (!String(req.headers['content-type'] || '').includes('application/json')) return res.status(415).json({ error: 'JSON required' });
  if (req.headers.origin) { try { if (new URL(req.headers.origin).host !== req.headers.host) return res.status(403).json({ error: 'Invalid origin' }); } catch { return res.status(403).json({ error: 'Invalid origin' }); } }
  try {
    const body = typeof req.body === 'string' ? JSON.parse(req.body) : req.body;
    if (!body || JSON.stringify(body).length > 22000) return res.status(400).json({ error: 'Invalid request.' });
    const record = body.record, b = record?.basicData;
    if (!record || !b || !String(b.fullName || '').trim() || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(String(b.email || '')) ||
        !/^[0-9]{10}$/.test(String(b.phone || '').replace(/\D/g, '').slice(-10)) || !/^[-a-f0-9]{36}$/.test(String(record.requestId || '')))
      return res.status(400).json({ error: 'Complete your name, email and mobile number first.' });
    record.regId = '';
    const out = await claimPayment(record, req.waitUntil);
    return res.status(200).json({ ok: true, regId: out.regId, accessCode: accessCode(out.regId, secret),
      paymentMode: out.payment.mode, paymentId: out.payment.paymentId, orderId: out.payment.orderId });
  } catch (error) {
    return res.status(error.status || 502).json({ error: error.message || 'Could not check your payment.', alreadyRegistered: !!error.alreadyRegistered });
  }
}
