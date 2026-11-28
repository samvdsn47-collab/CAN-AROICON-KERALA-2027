import { get } from '@vercel/blob';
import { createHmac, timingSafeEqual } from 'node:crypto';

export default async function handler(req, res) {
  res.setHeader('Cache-Control', 'private, no-store');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  if (req.method !== 'GET') return res.status(405).end();
  const secret = process.env.REGISTRATION_SECRET;
  const id = String(req.query.regId || '');
  const ext = String(req.query.ext || '');
  const token = String(req.query.token || '');
  const amendmentId = String(req.query.amendmentId || '');
  if (!secret || !/^AROI27-[A-Za-z0-9_-]{4,80}$/.test(id) || !['jpg', 'png', 'webp'].includes(ext) || !/^[a-f0-9]{64}$/.test(token) || (amendmentId && !/^[a-f0-9-]{36}$/.test(amendmentId))) {
    return res.status(404).end();
  }
  const expected = createHmac('sha256', secret).update(amendmentId ? 'proof-accompanying-v1:' + id + ':' + amendmentId : 'proof-v1:' + id).digest('hex');
  if (!timingSafeEqual(Buffer.from(token, 'hex'), Buffer.from(expected, 'hex'))) return res.status(404).end();
  try {
    const result = await get('payment-proofs/' + id + (amendmentId ? '-accompanying-' + amendmentId : '') + '.' + ext, { access: 'private' });
    if (!result || result.statusCode !== 200 || !result.stream) return res.status(404).end();
    res.setHeader('Content-Type', result.blob.contentType);
    res.setHeader('Content-Disposition', 'inline');
    res.status(200);
    for await (const chunk of result.stream) res.write(chunk);
    return res.end();
  } catch {
    return res.status(404).end();
  }
}
