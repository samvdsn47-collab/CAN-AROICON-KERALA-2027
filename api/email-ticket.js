import { timingSafeEqual } from 'node:crypto';
import { accessCode } from './rooms.js';

// Emails the delegate their pass: the ticket picture inside the email and the same pass as a PDF.
// The Apps Script sends it only to the email saved with the registration.
export default async function handler(req, res) {
  res.setHeader('Cache-Control', 'no-store');
  if (req.method !== 'POST') return res.status(405).json({ error: 'POST required' });
  const secret = process.env.REGISTRATION_SECRET, url = process.env.GOOGLE_SHEETS_WEBHOOK_URL;
  if (!secret || !url) return res.status(503).json({ error: 'Email is not available right now.' });
  if (!String(req.headers['content-type'] || '').includes('application/json')) return res.status(415).json({ error: 'JSON required' });
  if (req.headers.origin) { try { if (new URL(req.headers.origin).host !== req.headers.host) return res.status(403).json({ error: 'Invalid origin' }); } catch { return res.status(403).json({ error: 'Invalid origin' }); } }
  let body;
  try { body = typeof req.body === 'string' ? JSON.parse(req.body) : req.body; } catch { return res.status(400).json({ error: 'Invalid request.' }); }
  const regId = String(body?.regId || '');
  if (!/^AROI27-[A-Za-z0-9_-]{3,80}$/.test(regId)) return res.status(400).json({ error: 'Invalid registration.' });
  const expected = accessCode(regId, secret), given = String(body?.accessCode || '').trim().toLowerCase();
  if (given.length !== expected.length || !timingSafeEqual(Buffer.from(given), Buffer.from(expected))) return res.status(401).json({ error: 'Not allowed.' });
  const image = String(body?.image || ''), pdf = String(body?.pdf || '');
  const base64 = /^[A-Za-z0-9+/]+={0,2}$/;
  if (!image || !pdf || image.length > 1600000 || pdf.length > 1600000 || !base64.test(image) || !base64.test(pdf)) return res.status(400).json({ error: 'The pass picture is missing or too large.' });
  try {
    const response = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ secret, action: 'emailTicket', regId, image, pdf }), redirect: 'follow', signal: AbortSignal.timeout(45000) });
    const data = await response.json();
    if (!response.ok || !data.ok) return res.status(502).json({ error: data.error || 'The email could not be sent.' });
    return res.status(200).json({ ok: true, to: data.to });
  } catch {
    return res.status(502).json({ error: 'The email could not be sent. Please retry.' });
  }
}
