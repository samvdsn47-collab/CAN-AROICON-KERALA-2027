// Reads sessions from the scientific programme pop-up and writes a calendar file.
// Used by build-popups.mjs; can also be run on its own:
//   node scripts/programme-sessions.mjs popups/scientific-programme.html [out.ics]
import { readFileSync, writeFileSync } from 'node:fs';

const MONTHS = { january: 1, february: 2, march: 3, april: 4, may: 5, june: 6, july: 7, august: 8, september: 9, october: 10, november: 11, december: 12 };
const decode = (s) => s.replace(/<[^>]+>/g, ' ').replace(/&amp;/g, '&').replace(/&nbsp;/g, ' ').replace(/&#39;|&rsquo;/g, '’').replace(/&quot;/g, '"').replace(/\s+/g, ' ').trim();

export function readSessions(html) {
  const sessions = [];
  const pages = html.split('<section class="page').slice(1);
  for (const page of pages) {
    const day = page.match(/<div class="dayband"><b>([^<]*)<\/b><span>[^,<]*,\s*(\d{1,2})\s+([A-Za-z]+)\s+(\d{4})<\/span>(?:<i>([^<]*)<\/i>)?/);
    if (!day) continue;
    const [, dayLabel, dd, monthName, yyyy, track] = day;
    const month = MONTHS[monthName.toLowerCase()];
    if (!month) throw new Error('Unknown month ' + monthName);
    const items = page.split('<div class="it">').slice(1);
    for (const item of items) {
      const tm = item.match(/<div class="tm">\s*(\d{1,2})[.:](\d{2})\s*[–-]\s*(\d{1,2})[.:](\d{2})\s*<\/div>/);
      if (!tm) continue;
      const h3 = item.match(/<h3>([\s\S]*?)<\/h3>/);
      const special = item.match(/<div class="special">([\s\S]*?)<\/div>/);
      let title, tag = '', details = [];
      if (h3) {
        title = decode(h3[1].replace(/<span class="tag2"[^>]*>[\s\S]*?<\/span>/g, ''));
        tag = decode((h3[1].match(/<span class="tag2"[^>]*>([\s\S]*?)<\/span>/) || [, ''])[1]);
        const spk = item.match(/<div class="spk">([\s\S]*?)<\/div>/);
        if (spk) details.push(decode(spk[1]));
        for (const t of item.matchAll(/<div class="talk"><span class="n"[^>]*>(\d+)<\/span><div>([\s\S]*?)<\/div><\/div>/g)) details.push(t[1] + '. ' + decode(t[2]));
        const panel = item.match(/<div class="panel">([\s\S]*?)<\/div>/);
        if (panel) details.push(decode(panel[1].replace(/<br\s*\/?>/g, ' – ')));
      } else if (special) {
        title = decode(special[1].replace(/<svg[\s\S]*?<\/svg>/g, ''));
      } else {
        continue; // lunch and tea breaks
      }
      sessions.push({
        day: decode(dayLabel), track: decode(track || ''), tag,
        date: [Number(yyyy), month, Number(dd)],
        start: [Number(tm[1]), Number(tm[2])], end: [Number(tm[3]), Number(tm[4])],
        title, speaker: details.join('\n'),
      });
    }
  }
  return sessions;
}

const pad = (n) => String(n).padStart(2, '0');
const stamp = ([y, m, d], [hh, mm]) => `${y}${pad(m)}${pad(d)}T${pad(hh)}${pad(mm)}00`;
const esc = (s) => s.replace(/\\/g, '\\\\').replace(/;/g, '\\;').replace(/,/g, '\\,').replace(/\r?\n/g, '\\n');
function fold(line) {
  const out = []; let rest = Buffer.from(line, 'utf8');
  while (rest.length > 74) {
    let cut = 74; while ((rest[cut] & 0xc0) === 0x80) cut--;
    out.push(rest.subarray(0, cut).toString('utf8')); rest = rest.subarray(cut);
  }
  out.push(rest.toString('utf8'));
  return out.join('\r\n ');
}

export function toIcs(sessions, { location, url }) {
  const lines = [
    'BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//AROI Kerala//CAN Kerala AROICON 2027//EN', 'CALSCALE:GREGORIAN', 'METHOD:PUBLISH',
    'X-WR-CALNAME:CAN Kerala AROICON 2027', 'X-WR-TIMEZONE:Asia/Kolkata',
    'BEGIN:VTIMEZONE', 'TZID:Asia/Kolkata', 'BEGIN:STANDARD', 'DTSTART:19700101T000000', 'TZOFFSETFROM:+0530', 'TZOFFSETTO:+0530', 'TZNAME:IST', 'END:STANDARD', 'END:VTIMEZONE',
  ];
  sessions.forEach((s, i) => {
    const details = [s.speaker, [s.day, s.track].filter(Boolean).join(' · '), s.tag, 'CAN Kerala AROICON 2027 · ' + url].filter(Boolean).join('\n');
    lines.push('BEGIN:VEVENT',
      `UID:aroicon2027-${stamp(s.date, s.start)}-${i}@can-aroicon-kerala-2027`,
      'DTSTAMP:20261128T000000Z',
      `DTSTART;TZID=Asia/Kolkata:${stamp(s.date, s.start)}`,
      `DTEND;TZID=Asia/Kolkata:${stamp(s.date, s.end)}`,
      fold('SUMMARY:' + esc(s.title)),
      fold('DESCRIPTION:' + esc(details)),
      fold('LOCATION:' + esc(location)),
      'END:VEVENT');
  });
  lines.push('END:VCALENDAR');
  return lines.join('\r\n') + '\r\n';
}

if (process.argv[1] && process.argv[1].endsWith('programme-sessions.mjs')) {
  const sessions = readSessions(readFileSync(process.argv[2] || 'popups/scientific-programme.html', 'utf8'));
  for (const s of sessions) console.log(s.date.join('-'), s.start.join(':'), '-', s.end.join(':'), '|', s.title, '|', s.speaker);
  console.log(sessions.length, 'sessions');
  if (process.argv[3]) writeFileSync(process.argv[3], toIcs(sessions, { location: 'KPM Tripenta Hotel, Mini Bypass Road, Eranhipalam, Kozhikode 673006', url: 'https://can-aroicon-kerala-2027.pages.dev/' }));
}
