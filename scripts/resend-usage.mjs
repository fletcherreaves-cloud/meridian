// How much email Meridian has sent through Resend, and which plan the account is on (owner, 2026-12-28: "review resend and
// make sure we know our limits"). Sends one email, to Resend's own test inbox (delivered@resend.dev), because only a
// send reports the plan and the usage so far. This repo's workflow logs are public, so it prints COUNTS and
// fixed category names only: never an address, a subject or a store.
//
// Plan: Resend sends the `x-resend-daily-quota` header to free accounts only (docs, "Usage limits"). Free = 100 emails a day,
// reset at midnight UTC, and one over the limit is refused, not queued. Paid = monthly limit only. Every recipient counts.
import { pathToFileURL } from 'node:url';
import { RESEND_FROM } from './lib/resend-notify.mjs';

export function categoryOf(subject = '') {
  const s = String(subject);
  if (/sign-in link/i.test(s)) return 'Invites and sign-in links';
  if (/scheduled pull|sync fail|workflow|stale|recovered/i.test(s)) return 'Data pull warnings';
  if (/digest|weekly|platform/i.test(s)) return 'Digests';
  if (/time off/i.test(s)) return 'Time Off notices';
  if (/\bEOM\b|count/i.test(s)) return 'EOM and counts';
  if (/report/i.test(s)) return 'Reports';
  return 'Other';
}
const recipients = e => ['to', 'cc', 'bcc'].reduce((n, k) => n + (Array.isArray(e[k]) ? e[k].length : e[k] ? 1 : 0), 0);
export function tally(emails = []) {
  const days = {}, kinds = {};
  for (const e of emails) {
    const n = Math.max(1, recipients(e)), day = new Date(e.created_at).toISOString().slice(0, 10), kind = categoryOf(e.subject);
    days[day] = (days[day] || 0) + n; kinds[kind] = (kinds[kind] || 0) + n;
  }
  return { days, kinds };
}
export function planLine(headers) {
  const day = headers.get('x-resend-daily-quota'), month = headers.get('x-resend-monthly-quota');
  return `Plan: ${day != null ? `FREE (100 a day). Used today (UTC): ${day}` : month != null ? 'PAID (no daily limit)' : 'unknown, no usage headers came back'}. Used this month: ${month ?? 'unknown'}`;
}

async function main() {
  const key = process.env.RESEND_API_KEY;
  if (!key) throw new Error('RESEND_API_KEY is not set');
  const t = await fetch('https://api.resend.com/emails', { method: 'POST', headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ from: RESEND_FROM, to: 'delivered@resend.dev', subject: 'Usage check', text: 'Usage check' }) });
  console.log(planLine(t.headers));
  console.log(`Test send: ${t.status}. Usage headers: ${[...t.headers.keys()].filter(k => /quota|ratelimit/.test(k)).join(', ') || 'none'}`);
  const since = Date.now() - Number(process.env.DAYS || 14) * 86400e3, all = [];
  let after = '';
  for (let page = 0; page < 40; page++) {
    const r = await fetch(`https://api.resend.com/emails?limit=100${after ? `&after=${encodeURIComponent(after)}` : ''}`, { headers: { Authorization: `Bearer ${key}` } });
    if (!r.ok) { const j = await r.json().catch(() => ({})); console.log(`Could not list emails: ${r.status} ${String(j.name || '').replace(/[^a-z_]/gi, '')}`); break; }
    const j = await r.json(), rows = j.data || [];
    all.push(...rows.filter(e => new Date(e.created_at).getTime() >= since));
    if (!j.has_more || !rows.length || new Date(rows[rows.length - 1].created_at).getTime() < since) break;
    after = rows[rows.length - 1].id;
    await new Promise(res => setTimeout(res, 250));
  }
  const { days, kinds } = tally(all);
  console.log('Emails per day (UTC):'); for (const d of Object.keys(days).sort()) console.log(`  ${d}  ${days[d]}`);
  console.log('By kind:'); for (const [k, n] of Object.entries(kinds).sort((a, b) => b[1] - a[1])) console.log(`  ${n}  ${k}`);
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) main().catch(e => { console.error(e.message); process.exit(1); });
