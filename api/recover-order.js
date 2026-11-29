import { accessCode } from './rooms.js';
import { razorpayReady } from '../lib/razorpay.js';
import { recoverOrder, sheetPost } from '../lib/recovery.js';

// Called by the delegate's own browser when it comes back to the site after paying: if the order it
// created was paid, the registration is saved now and the pass returned. The request ID (known only to
// that browser) must match the kept form, so nobody else can open the pass with an order number.
export default async function handler(req, res) {
  res.setHeader('Cache-Control', 'no-store');
  if (req.method !== 'POST') return res.status(405).json({ error: 'POST required' });
  const secret = process.env.REGISTRATION_SECRET;
  if (!secret || !process.env.GOOGLE_SHEETS_WEBHOOK_URL || !razorpayReady()) return res.status(503).json({ error: 'Unavailable.' });
  if (!String(req.headers['content-type'] || '').includes('application/json')) return res.status(415).json({ error: 'JSON required' });
  if (req.headers.origin) { try { if (new URL(req.headers.origin).host !== req.headers.host) return res.status(403).json({ error: 'Invalid origin' }); } catch { return res.status(403).json({ error: 'Invalid origin' }); } }
  try {
    const body = typeof req.body === 'string' ? JSON.parse(req.body) : req.body;
    const orderId = String(body?.orderId || ''), requestId = String(body?.requestId || '');
    if (!/^order_[A-Za-z0-9]+$/.test(orderId) || !/^[-a-f0-9]{36}$/.test(requestId)) return res.status(400).json({ error: 'Invalid request.' });
    const pending = await sheetPost('getPending', { orderId });
    if (!pending.ok || !pending.found || pending.record?.requestId !== requestId) return res.status(404).json({ status: 'unknown' });
    const out = await recoverOrder(orderId, req.waitUntil);
    if (out.status !== 'saved') return res.status(200).json({ status: out.status });
    return res.status(200).json({ ok: true, status: 'saved', regId: out.regId, accessCode: accessCode(out.regId, secret),
      paymentMode: out.payment?.mode, paymentId: out.payment?.paymentId, orderId });
  } catch (error) {
    return res.status(error.status || 502).json({ error: error.message || 'Could not check the payment.', alreadyRegistered: !!error.alreadyRegistered });
  }
}
