import { issueSignedToken, presignUrl } from '@vercel/blob';

const PATHS = {
  brochure: 'conference-documents/CAN-Kerala-AROICON-2027-Online-Final.pdf',
  programme: 'conference-documents/CAN-Kerala-AROICON-2027-Scientific-Programme-Final.pdf',
};
export default async function handler(req, res) {
  if (req.method !== 'GET') return res.status(405).end();
  const pathname = PATHS[String(req.query.kind || '')];
  if (!pathname) return res.status(404).end();
  try {
    const validUntil = Date.now() + 5 * 60 * 1000;
    const token = await issueSignedToken({ pathname, operations: ['get'], validUntil });
    const { presignedUrl } = await presignUrl(token, { pathname, operation: 'get', access: 'private', validUntil });
    res.setHeader('Cache-Control', 'public, max-age=60');
    return res.redirect(302, presignedUrl);
  } catch {
    return res.status(503).json({ error: 'Document is temporarily unavailable.' });
  }
}
