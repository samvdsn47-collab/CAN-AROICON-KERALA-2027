// Bring the latest design output into the website.
//
//   1. In the design project:  python rebuild.py
//   2. Here:                    node scripts/sync-from-design.mjs [--pdfs]
//   3. Check the pop-ups, then commit and push (Cloudflare publishes it).
//
// Always rebuilds popups/ (and the programme calendar file) from <design>/out/web.
// With --pdfs it also copies the brochure, programme and abstracts PDFs from <design>/out/final.
// The design project is ../aroicon-2027-design/AROICON-2027-project unless AROICON_DESIGN is set.
// The Organising Committee PDF on the site is not built there (the design's Committee Directory
// has phone numbers), so it is never copied.
import { copyFileSync, existsSync, statSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const SITE = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const DESIGN = resolve(process.env.AROICON_DESIGN || join(SITE, '..', 'aroicon-2027-design', 'AROICON-2027-project'));
const WEB = join(DESIGN, 'out', 'web');
const FINAL = join(DESIGN, 'out', 'final');
// --pdfs copies all three; --pdfs=brochure (or programme, abstracts, comma-separated) copies only those.
const PDFS = {
  brochure: ['CAN-Kerala-AROICON-2027-Online-Final.pdf', 'Kerala-AROICON-27-Online.pdf'],
  programme: ['CAN-Kerala-AROICON-2027-Scientific-Programme-Final.pdf', 'Kerala-AROICON-27-Scientific-Programme.pdf'],
  abstracts: ['CAN-Kerala-AROICON-2027-Call-for-Abstracts-Final.pdf', 'Kerala-AROICON-27-Call-for-Abstracts.pdf'],
};

if (!existsSync(join(WEB, 'brochure.html'))) {
  console.error(`No design web export at ${WEB}. Run "python rebuild.py" in the design project first.`);
  process.exit(1);
}
console.log('Design project:', DESIGN, `(web export from ${statSync(join(WEB, 'brochure.html')).mtime.toLocaleString()})`);

const result = spawnSync(process.execPath, [join(SITE, 'scripts', 'build-popups.mjs'), WEB], { cwd: SITE, stdio: 'inherit' });
if (result.status !== 0) process.exit(result.status ?? 1);

const pdfArg = process.argv.find(a => a === '--pdfs' || a.startsWith('--pdfs='));
if (pdfArg) {
  const wanted = pdfArg === '--pdfs' ? Object.keys(PDFS) : pdfArg.slice('--pdfs='.length).split(',');
  for (const key of wanted) {
    if (!PDFS[key]) { console.error(`Unknown PDF "${key}"; use ${Object.keys(PDFS).join(', ')}`); process.exit(1); }
    const [from, to] = PDFS[key];
    copyFileSync(join(FINAL, from), join(SITE, 'documents', 'conference', to));
    console.log(`documents/conference/${to} <- ${from}`);
  }
} else {
  console.log('PDFs not copied (add --pdfs when the PDF content has changed).');
}
console.log('Next: check the pop-ups, then commit and push.');
