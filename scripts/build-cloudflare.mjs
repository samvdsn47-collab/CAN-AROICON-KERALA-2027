// Copies only the public site into dist/ for Cloudflare Pages.
// Server code, Apps Script and dashboard sources stay out of the published files.
import { cpSync, existsSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';

const PUBLIC = ['index.html', 'assets', 'popups', 'documents'];
rmSync('dist', { recursive: true, force: true });
mkdirSync('dist');
for (const entry of PUBLIC) {
  if (existsSync(entry)) cpSync(entry, 'dist/' + entry, { recursive: true });
}
writeFileSync('dist/_headers', [
  '/assets/*',
  '  Cache-Control: public, max-age=604800',
  '/documents/*',
  '  Cache-Control: public, max-age=86400',
  '/documents/AROICON-2027-Programme.ics',
  '  Content-Type: text/calendar; charset=utf-8',
  '/*',
  '  X-Content-Type-Options: nosniff',
  '  Referrer-Policy: strict-origin-when-cross-origin',
  '',
].join('\n'));
console.log('Built dist/ with', PUBLIC.join(', '));
