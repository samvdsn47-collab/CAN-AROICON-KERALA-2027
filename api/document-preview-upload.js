import { put } from '@vercel/blob';
import { createHash, timingSafeEqual } from 'node:crypto';
const HASH='dd088b6011306619fe34b318967eac0b6547012c151eb47aa254cf6adffae27b';
export default async function handler(req,res){
  if(req.method!=='POST')return res.status(405).end();
  const given=String(req.headers.authorization||'').replace(/^Bearer /,'');
  const digest=createHash('sha256').update(given).digest('hex');
  if(!given||!timingSafeEqual(Buffer.from(digest),Buffer.from(HASH)))return res.status(403).end();
  const base64=String(req.body?.base64||'');
  if(base64.length>500000||!/^[A-Za-z0-9+/]+={0,2}$/.test(base64))return res.status(400).end();
  const bytes=Buffer.from(base64,'base64');
  if(bytes.length<100||bytes.length>350000||bytes.subarray(0,5).toString()!=='%PDF-')return res.status(400).end();
  const blob=await put('conference-documents/CAN-Kerala-AROICON-2027-Scientific-Programme-Preview.pdf',bytes,{access:'private',contentType:'application/pdf',allowOverwrite:true});
  return res.status(200).json({ok:true,size:bytes.length,pathname:blob.pathname});
}
