import { issueSignedToken, presignUrl } from '@vercel/blob';
import { createHash, timingSafeEqual } from 'node:crypto';

const TOKEN_HASH = '3590eb8994a6254f9318c3e40b2fd7217f40c8f68c1028bec16af0d3fc85cf82';
const PATHS = {
  brochure: 'conference-documents/CAN-Kerala-AROICON-2027-Online-Final.pdf',
  programme: 'conference-documents/CAN-Kerala-AROICON-2027-Scientific-Programme-Final.pdf',
};
export default async function handler(req, res) {
  res.setHeader('Cache-Control', 'no-store');
  if (req.method !== 'POST') return res.status(405).end();
  const supplied = String(req.headers.authorization || '').replace(/^Bearer /, '');
  const digest = createHash('sha256').update(supplied).digest('hex');
  if (!supplied || !timingSafeEqual(Buffer.from(digest), Buffer.from(TOKEN_HASH))) return res.status(403).end();
  const pathname = PATHS[req.body?.kind];
  if (!pathname) return res.status(400).json({ error: 'Invalid document' });
  try {
    const validUntil = Date.now() + 15 * 60 * 1000;
    const token = await issueSignedToken({
      pathname, operations: ['put'], validUntil,
      allowedContentTypes: ['application/pdf'], maximumSizeInBytes: 12000000,
    });
    const { presignedUrl } = await presignUrl(token, { pathname, operation: 'put', validUntil });
    return res.status(200).json({ presignedUrl });
  } catch (error) {
    return res.status(500).json({ error: error?.message || 'Could not prepare upload' });
  }
}
