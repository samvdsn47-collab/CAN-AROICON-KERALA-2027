import { timingSafeEqual } from 'node:crypto';
import { accessCode } from './rooms.js';

// Delegate passwords. "set": a logged-in delegate chooses a password (their mobile number then stops working
// for login). "requestReset": emails a 6-digit code. "reset": the code plus a new password.
// The Apps Script keeps only a salted, keyed hash of each password, outside the Sheet.
export default async function handler(req, res) {
  res.setHeader('Cache-Control', 'no-store');
  if (req.method !== 'POST') return res.status(405).json({ error: 'POST required' });
  const secret = process.env.REGISTRATION_SECRET, url = process.env.GOOGLE_SHEETS_WEBHOOK_URL;
  if (!secret || !url) return res.status(503).json({ error: 'Passwords are not available right now.' });
  if (!String(req.headers['content-type'] || '').includes('application/json')) return res.status(415).json({ error: 'JSON required' });
  if (req.headers.origin) { try { if (new URL(req.headers.origin).host !== req.headers.host) return res.status(403).json({ error: 'Invalid origin' }); } catch { return res.status(403).json({ error: 'Invalid origin' }); } }
  let body;
  try { body = typeof req.body === 'string' ? JSON.parse(req.body) : req.body; } catch { return res.status(400).json({ error: 'Invalid request.' }); }
  if (!body || JSON.stringify(body).length > 1000) return res.status(400).json({ error: 'Invalid request.' });
  const validEmail = e => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(e) && e.length <= 254;
  const strong = p => typeof p === 'string' && p.length >= 8 && p.length <= 64 && /[A-Za-z]/.test(p) && /\d/.test(p);
  const weak = { error: 'Use 8 to 64 characters with at least one letter and one number.' };
  const post = async payload => {
    const response = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ secret, ...payload }), redirect: 'follow', signal: AbortSignal.timeout(25000) });
    if (!response.ok) throw new Error();
    return response.json();
  };
  try {
    if (body.action === 'set') {
      const regId = String(body.regId || '');
      if (!/^AROI27-[A-Za-z0-9_-]{3,80}$/.test(regId)) return res.status(400).json({ error: 'Invalid registration.' });
      const expected = accessCode(regId, secret), given = String(body.accessCode || '').trim().toLowerCase();
      if (given.length !== expected.length || !timingSafeEqual(Buffer.from(given), Buffer.from(expected))) return res.status(401).json({ error: 'Please log in again.' });
      if (!strong(body.password)) return res.status(400).json(weak);
      const data = await post({ action: 'setPassword', regId, password: body.password });
      return data.ok ? res.status(200).json({ ok: true }) : res.status(400).json({ error: data.error || 'The password could not be saved.' });
    }
    if (body.action === 'requestReset') {
      const email = String(body.email || '').trim().toLowerCase();
      if (!validEmail(email)) return res.status(400).json({ error: 'Enter your registered email address.' });
      const data = await post({ action: 'requestReset', email });
      if (!data.ok) return res.status(429).json({ error: data.error || 'Please try again later.' });
      return res.status(200).json({ ok: true });
    }
    if (body.action === 'reset') {
      const email = String(body.email || '').trim().toLowerCase(), code = String(body.code || '').replace(/\D/g, '');
      if (!validEmail(email) || !/^\d{6}$/.test(code)) return res.status(400).json({ error: 'Enter your email and the 6-digit code from the email.' });
      if (!strong(body.password)) return res.status(400).json(weak);
      const data = await post({ action: 'resetPassword', email, code, password: body.password });
      return data.ok ? res.status(200).json({ ok: true }) : res.status(400).json({ error: data.error || 'The password could not be reset.' });
    }
    return res.status(400).json({ error: 'Invalid request.' });
  } catch {
    return res.status(502).json({ error: 'Could not reach the registration database. Please retry.' });
  }
}
