import { issueSignedToken, presignUrl } from '@vercel/blob';

const DOCUMENTS = {
  brochure: {
    full: 'conference-documents/CAN-Kerala-AROICON-2027-Online-Final.pdf',
    preview: 'conference-documents/CAN-Kerala-AROICON-2027-Online-Final.pdf',
    size: 11672202,
    name: 'CAN-Kerala-AROICON-2027-Online-Final.pdf',
  },
  committee: {
    full: 'conference-documents/CAN-Kerala-AROICON-2027-Organising-Committee.pdf',
    preview: 'conference-documents/CAN-Kerala-AROICON-2027-Organising-Committee.pdf',
    size: 1369325,
    name: 'CAN-Kerala-AROICON-2027-Organising-Committee.pdf',
  },
  programme: {
    full: 'conference-documents/CAN-Kerala-AROICON-2027-Scientific-Programme-Final.pdf',
    preview: 'conference-documents/CAN-Kerala-AROICON-2027-Scientific-Programme-Preview.pdf',
    size: 216075,
    name: 'CAN-Kerala-AROICON-2027-Scientific-Programme-Preview.pdf',
  },
};
export default async function handler(req, res) {
  if (req.method !== 'GET') return res.status(405).end();
  const doc = DOCUMENTS[String(req.query.kind || '')];
  if (!doc) return res.status(404).end();
  try {
    if (req.query.view === '1') {
      const raw = String(req.headers.range || '');
      const match = raw.match(/^bytes=(\d+)-(\d*)$/);
      if (raw && !match) return res.status(416).end();
      const start = match ? Number(match[1]) : 0;
      if (!Number.isSafeInteger(start) || start >= doc.size) {
        res.setHeader('Content-Range', 'bytes */' + doc.size);
        return res.status(416).end();
      }
      const requestedEnd = match && match[2] ? Number(match[2]) : doc.size - 1;
      const end = Math.min(doc.size - 1, requestedEnd, start + 1048575);
      if (!Number.isSafeInteger(end) || end < start) return res.status(416).end();
      const validUntil = Date.now() + 5 * 60 * 1000;
      const token = await issueSignedToken({ pathname: doc.preview, operations: ['get'], validUntil });
      const { presignedUrl } = await presignUrl(token, { pathname: doc.preview, operation: 'get', access: 'private', validUntil });
      const upstream = await fetch(presignedUrl, { headers: { Range: 'bytes=' + start + '-' + end } });
      if (upstream.status !== 206 || !upstream.body) return res.status(502).end();
      res.setHeader('Content-Type', 'application/pdf');
      res.setHeader('Content-Disposition', 'inline; filename="' + doc.name + '"');
      res.setHeader('X-Content-Type-Options', 'nosniff');
      res.setHeader('Accept-Ranges', 'bytes');
      res.setHeader('Content-Range', 'bytes ' + start + '-' + end + '/' + doc.size);
      res.setHeader('Content-Length', String(end - start + 1));
      res.setHeader('Cache-Control', 'public, max-age=300');
      res.status(206);
      for await (const chunk of upstream.body) res.write(chunk);
      return res.end();
    }
    const pathname = doc.full;
    const validUntil = Date.now() + 5 * 60 * 1000;
    const token = await issueSignedToken({ pathname, operations: ['get'], validUntil });
    const { presignedUrl } = await presignUrl(token, { pathname, operation: 'get', access: 'private', validUntil });
    res.setHeader('Cache-Control', 'public, max-age=60');
    return res.redirect(302, presignedUrl);
  } catch {
    return res.status(503).json({ error: 'Document is temporarily unavailable.' });
  }
}
