import { put } from '@vercel/blob';
export const config = { api: { bodyParser: false } };
export default async function handler(req, res) {
  if (req.method !== 'POST') return res.status(405).end();
  if (req.headers['x-upload-token'] !== 'e6f90epiwu8kn3zphp3xgeb5zks6agv4hdrh1ewxexifdgpwvvw8q3kfqeb77ce45pf7kbkzqkchb08y69p3') return res.status(403).end();
  try {
    const result = await put('conference-documents/CAN-Kerala-AROICON-2027-Organising-Committee.pdf', req, {
      access: 'private', addRandomSuffix: false, allowOverwrite: true, contentType: 'application/pdf'
    });
    return res.status(200).json({ pathname: result.pathname });
  } catch (error) {
    return res.status(500).json({ error: String(error) });
  }
}