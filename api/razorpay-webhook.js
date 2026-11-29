import { createHmac, timingSafeEqual } from 'node:crypto';
import { recoverOrder } from '../lib/recovery.js';

// Razorpay calls this when a payment is captured, even if the delegate's phone lost the page.
// Set it up in Razorpay: Account & Settings → Webhooks → URL https://can-aroicon-kerala-2027.pages.dev/api/razorpay-webhook,
// events payment.captured and order.paid, and the same secret as RAZORPAY_WEBHOOK_SECRET in Cloudflare.
export default async function handler(req, res) {
  res.setHeader('Cache-Control', 'no-store');
  if (req.method !== 'POST') return res.status(405).json({ error: 'POST required' });
  const secret = String(process.env.RAZORPAY_WEBHOOK_SECRET || '').trim();
  if (!secret) return res.status(503).json({ error: 'Webhook not configured.' });
  const raw = typeof req.rawBody === 'string' ? req.rawBody : (typeof req.body === 'string' ? req.body : '');
  const given = String(req.headers['x-razorpay-signature'] || '');
  const expected = createHmac('sha256', secret).update(raw).digest('hex');
  if (!raw || given.length !== expected.length || !timingSafeEqual(Buffer.from(given), Buffer.from(expected))) return res.status(401).json({ error: 'Bad signature.' });
  let event;
  try { event = JSON.parse(raw); } catch { return res.status(400).json({ error: 'Invalid body.' }); }
  const orderId = event?.payload?.payment?.entity?.order_id || event?.payload?.order?.entity?.id || '';
  if (!['payment.captured', 'order.paid'].includes(event?.event) || !/^order_[A-Za-z0-9]+$/.test(orderId)) return res.status(200).json({ ok: true, ignored: true });
  try {
    const out = await recoverOrder(orderId, req.waitUntil);
    return res.status(200).json({ ok: true, status: out.status });
  } catch (error) {
    // A non-2xx answer makes Razorpay retry later, which is what we want if the Sheet was briefly unreachable.
    return res.status(502).json({ error: error.message || 'Could not save.' });
  }
}
