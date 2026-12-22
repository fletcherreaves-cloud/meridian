// supabase/functions/resend-webhook/handler.js -- the testable core of the Resend delivery webhook (Time Off
// communication console, 2026-12-22). index.ts only wires Deno.serve + the service-role client to this.
//
// What it does with one verified event:
//   1. maps the event type to an email_log status (sent / delivered / delayed / bounced / complained / failed);
//      anything else (opened, clicked) is acknowledged and ignored;
//   2. finds the email_log row by Resend's message id and moves its status FORWARD only (nextEmailStatus) -- a late
//      "delayed" never overwrites "delivered";
//   3. no row for that id (an email this app sent before logging existed, or from a sender that doesn't log, like the
//      EOM digests): a bounce / complaint / failure is still recorded as an 'other' row so it can't go unseen; a plain
//      sent / delivered / delayed for an unknown id is ignored;
//   4. a permanent bounce or a spam complaint flags the address in email_suppressions, so automated reminders and the
//      8am summary skip it until an admin fixes or clears it.
// Every write is best-effort: the response is 200 once the signature is good, so Resend does not retry a valid event
// forever over a database hiccup (the event is logged to the function log instead).

import { verifySvixWebhook, resendEventStatus, nextEmailStatus, suppressionReason, bounceDetail, normEmail } from '../_shared/email-log.js';

const json = (body, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

export async function handleResendWebhook(req, { svc, secret, nowSec } = {}) {
  if (req.method !== 'POST') return json({ error: 'Method not allowed' }, 405);
  const body = await req.text();
  const v = await verifySvixWebhook({ secret, headers: req.headers, body, nowSec });
  if (!v.ok) {
    console.warn('[resend-webhook] rejected:', v.reason);
    return json({ error: 'invalid signature' }, 401);
  }
  let evt;
  try { evt = JSON.parse(body); } catch { return json({ error: 'bad json' }, 400); }
  const status = resendEventStatus(evt?.type);
  if (!status) return json({ ok: true, ignored: evt?.type || 'unknown' });

  const data = evt.data || {};
  const messageId = data.email_id || data.id || null;
  const at = evt.created_at || data.created_at || new Date().toISOString();
  const recipients = (Array.isArray(data.to) ? data.to : [data.to]).map(normEmail).filter(Boolean);
  const detail = status === 'bounced' ? bounceDetail(data) : status === 'failed' ? String(data.failed?.reason || data.reason || '').slice(0, 500) || null : null;
  const result = { ok: true, status, updated: false, inserted: false, suppressed: 0 };

  try {
    let row = null;
    if (messageId) {
      const { data: rows, error } = await svc.from('email_log').select('id, status').eq('provider_message_id', messageId).limit(1);
      if (error) console.warn('[resend-webhook] lookup failed:', error.message);
      row = rows && rows[0] ? rows[0] : null;
    }
    if (row) {
      const next = nextEmailStatus(row.status, status);
      if (next !== row.status) {
        const patch = { status: next, status_at: at };
        if (detail) patch.error = detail;
        const { error } = await svc.from('email_log').update(patch).eq('id', row.id);
        if (error) console.warn('[resend-webhook] update failed:', error.message);
        else result.updated = true;
      }
    } else if (['bounced', 'complained', 'failed'].includes(status) && recipients.length) {
      const { error } = await svc.from('email_log').insert(recipients.map(r => ({
        kind: 'other', recipient_email: r, subject: data.subject ? String(data.subject).slice(0, 300) : null,
        provider_message_id: recipients.length === 1 ? messageId : null, status, status_at: at, error: detail, source: 'resend-webhook',
      })));
      if (error) console.warn('[resend-webhook] insert failed:', error.message);
      else result.inserted = true;
    }

    const reason = suppressionReason(status, data);
    if (reason) {
      for (const email of recipients) {
        const { error } = await svc.from('email_suppressions').upsert({
          email, reason, detail, provider_message_id: messageId, last_event_at: at, cleared_at: null, cleared_by: null,
        }, { onConflict: 'tenant_id,email' });
        if (error) console.warn('[resend-webhook] suppression write failed:', error.message);
        else result.suppressed++;
      }
    }
  } catch (e) {
    console.warn('[resend-webhook] write threw:', e?.message || e);
  }
  return json(result);
}
