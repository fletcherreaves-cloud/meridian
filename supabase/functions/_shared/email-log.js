// supabase/functions/_shared/email-log.js -- email logging shared by auth-send-email, send-push and resend-webhook
// (Time Off communication console, 2026-12-22; table: supabase/schema-timeoff-comm-console-2026-12-22.sql).
//
// Plain JS (no Deno-only APIs, no imports) so the same file runs in the Edge Functions and in vitest.
//
// THE ONE RULE: logging never blocks or fails a send. Every function that touches the database here catches its own
// errors, logs a warning, and returns; each is also time-boxed (LOG_TIMEOUT_MS) so a slow database can't hold up an
// Auth hook (GoTrue waits on auth-send-email before it answers the person asking for a link).

export const LOG_TIMEOUT_MS = 1000; // the Auth hook (auth-send-email) must answer GoTrue within ~5s total; two log steps + the Resend call stay well inside it
export const REMINDER_CLAIM_WINDOW_MS = 15 * 60 * 1000;

export const normEmail = (e) => String(e || '').trim().toLowerCase();

// Status only moves forward. A late "delivery_delayed" must never overwrite "delivered", and a replayed "sent" must
// never undo a bounce.
export const STATUS_RANK = { queued: 0, sent: 1, delayed: 2, delivered: 3, failed: 4, bounced: 5, complained: 6 };
export function nextEmailStatus(current, incoming) {
  if (!(incoming in STATUS_RANK)) return current;
  if (!(current in STATUS_RANK)) return incoming;
  return STATUS_RANK[incoming] >= STATUS_RANK[current] ? incoming : current;
}

// Resend webhook event type -> email_log status. Anything else (opened, clicked, ...) is ignored.
export function resendEventStatus(type) {
  return ({
    'email.sent': 'sent',
    'email.delivered': 'delivered',
    'email.delivery_delayed': 'delayed',
    'email.bounced': 'bounced',
    'email.complained': 'complained',
    'email.failed': 'failed',
  })[String(type || '')] || null;
}

// Only a permanent bounce (or one Resend doesn't type) flags the address; a transient bounce (mailbox full, greylisted)
// is logged but the address stays usable.
export function suppressionReason(status, data) {
  if (status === 'complained') return 'complained';
  if (status !== 'bounced') return null;
  const type = String(data?.bounce?.type || '').toLowerCase();
  return type && type !== 'permanent' && type !== 'hard' ? null : 'bounced';
}
export function bounceDetail(data) {
  const b = data?.bounce || {};
  return [b.type, b.subType, b.message].filter(Boolean).join(' / ').slice(0, 500) || null;
}

// Which kind of auth email this is. `everSignedIn` comes from the hook's user.last_sign_in_at.
export function classifyAuthEmail({ actionType, hasInvite = false, everSignedIn = false, reminderClaimed = false } = {}) {
  if (actionType !== 'magiclink') return 'auth_other';
  if (reminderClaimed) return 'invite_reminder';
  if (hasInvite && !everSignedIn) return 'invite';
  return 'sign_in';
}

// Reads Resend's { id } off a successful send response without ever throwing.
export async function resendMessageId(resp) {
  try { const j = await resp.json(); return j && typeof j.id === 'string' ? j.id : null; } catch { return null; }
}

function timeout(p, ms = LOG_TIMEOUT_MS) {
  let timer;
  const t = new Promise(r => { timer = setTimeout(() => r({ error: { message: 'email_log timed out' } }), ms); });
  return Promise.race([Promise.resolve(p), t]).finally(() => clearTimeout(timer));
}

function rowFor(entry) {
  const row = {
    kind: entry.kind,
    recipient_email: normEmail(entry.email),
    profile_id: entry.profileId || null,
    loc: entry.loc ? String(entry.loc).replace(/^0+/, '') : null,
    subject: entry.subject ? String(entry.subject).slice(0, 300) : null,
    provider_message_id: entry.providerMessageId || null,
    status: entry.status || 'sent',
    error: entry.error ? String(entry.error).slice(0, 1000) : null,
    source: entry.source || null,
    meta: entry.meta || null,
  };
  if (entry.statusAt) row.status_at = entry.statusAt;
  return row;
}

// Insert one log row. If resend-webhook already wrote a placeholder for the same Resend id (a bounce that beat the
// sender's own insert), fill in the descriptive fields on that row instead and leave its status alone.
export async function logEmail(svc, entry) {
  try {
    if (!svc || !entry?.email || !entry?.kind) return null;
    const row = rowFor(entry);
    const { data, error } = await timeout(svc.from('email_log').insert(row).select('id').maybeSingle());
    if (!error) return data?.id || null;
    if (row.provider_message_id && /duplicate|unique|23505/i.test(String(error.code || '') + ' ' + String(error.message || ''))) {
      const { kind, profile_id, loc, subject, source, meta } = row;
      await timeout(svc.from('email_log').update({ kind, profile_id, loc, subject, source, meta }).eq('provider_message_id', row.provider_message_id));
      return null;
    }
    console.warn('[email-log] insert failed:', error.message);
    return null;
  } catch (e) {
    console.warn('[email-log] insert threw:', e?.message || e);
    return null;
  }
}

export async function updateEmailLog(svc, id, patch) {
  try {
    if (!svc || !id) return false;
    const p = { ...patch };
    if (p.status && !p.status_at) p.status_at = new Date().toISOString();
    if (p.error) p.error = String(p.error).slice(0, 1000);
    const { error } = await timeout(svc.from('email_log').update(p).eq('id', id));
    if (error) console.warn('[email-log] update failed:', error.message);
    return !error;
  } catch (e) {
    console.warn('[email-log] update threw:', e?.message || e);
    return false;
  }
}

// The nightly reminder job writes a 'queued' invite_reminder row right before it asks Auth for a link; the Auth hook
// claims the newest one for the same address (within 15 minutes) so the email is sent and logged AS a reminder.
export async function findQueuedReminder(svc, email, now = Date.now()) {
  try {
    if (!svc || !email) return null;
    const since = new Date(now - REMINDER_CLAIM_WINDOW_MS).toISOString();
    const { data, error } = await timeout(svc.from('email_log').select('id, meta, loc, profile_id')
      .eq('recipient_email', normEmail(email)).eq('kind', 'invite_reminder').eq('status', 'queued')
      .gte('created_at', since).order('created_at', { ascending: false }).limit(1));
    if (error) { console.warn('[email-log] reminder lookup failed:', error.message); return null; }
    return (data && data[0]) || null;
  } catch (e) {
    console.warn('[email-log] reminder lookup threw:', e?.message || e);
    return null;
  }
}

// ── Resend (Svix) webhook signature ─────────────────────────────────────────────────────────────
// Signed content: `${svix-id}.${svix-timestamp}.${raw body}`, HMAC-SHA256 with the base64 key after "whsec_".
// svix-signature holds one or more space-separated "v1,<base64>" entries (several during a secret rotation).
const b64ToBytes = (b64) => Uint8Array.from(atob(b64), c => c.charCodeAt(0));
const bytesToB64 = (bytes) => { let s = ''; for (const b of new Uint8Array(bytes)) s += String.fromCharCode(b); return btoa(s); };
function safeEqual(a, b) {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

export async function svixSignature(secret, id, timestamp, body) {
  const keyB64 = String(secret || '').replace(/^whsec_/, '');
  const key = await crypto.subtle.importKey('raw', b64ToBytes(keyB64), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const sig = await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(`${id}.${timestamp}.${body}`));
  return bytesToB64(sig);
}

// Returns { ok: true } or { ok: false, reason }. Fails closed on anything missing or malformed.
export async function verifySvixWebhook({ secret, headers, body, nowSec = Math.floor(Date.now() / 1000), toleranceSec = 300 }) {
  if (!secret) return { ok: false, reason: 'no secret configured' };
  const get = (k) => (typeof headers?.get === 'function' ? headers.get(k) : headers?.[k]) || '';
  const id = get('svix-id'), ts = get('svix-timestamp'), sigHeader = get('svix-signature');
  if (!id || !ts || !sigHeader) return { ok: false, reason: 'missing signature headers' };
  const tsNum = Number(ts);
  if (!Number.isFinite(tsNum) || Math.abs(nowSec - tsNum) > toleranceSec) return { ok: false, reason: 'timestamp outside tolerance' };
  let expected;
  try { expected = await svixSignature(secret, id, ts, body); } catch { return { ok: false, reason: 'bad secret' }; }
  const match = sigHeader.split(' ').some(part => {
    const [ver, sig] = part.split(',');
    return ver === 'v1' && sig && safeEqual(sig, expected);
  });
  return match ? { ok: true } : { ok: false, reason: 'signature mismatch' };
}
