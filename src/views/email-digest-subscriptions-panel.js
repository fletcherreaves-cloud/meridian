// @ts-nocheck
// ── Email Digest Subscriptions (owner req, 2026-09-01) ────────────────────────────────────────
// Owner, verbatim: "can we build out a section... to configure email reports? If we are being
// smart we will go ahead make this available based on users and allow anyone to sign up or opt
// in to whichever reports they want emailed to them."
//
// A flat, generic list driven by EMAIL_DIGEST_CATALOG (src/engine/email-digest-catalog.js) — one
// row per scheduled digest, a single subscribe/unsubscribe toggle each, no scope/period picker
// (these are org-wide scheduled emails, not the per-scope launchable reports "My Reports" already
// covers — see this file's own supabase.js counterpart for the full distinction). Adding a new
// digest to the catalog is the only change needed to make it selectable here.
import * as React from 'react';
import { ModalShell } from '../components/ModalShell.js';
import { EMAIL_DIGEST_CATALOG } from '../engine/email-digest-catalog.js';
import {
  loadMyEmailDigestSubscriptions, setEmailDigestSubscription,
  loadEomDigestConfig, saveEomDigestConfig,
  loadWeeklyDigestConfig, saveWeeklyDigestConfig,
} from '../lib/supabase.js';
import { InfoIcon } from '../engine/forecast.js';
import { utcHourToCtLabel } from '../utils/date.js';

const h = React.createElement;
const div = (p, ...c) => h('div', p, ...c);
const span = (p, ...c) => h('span', p, ...c);
const btn = (p, ...c) => h('button', p, ...c);

// Rowan pitch tier-A, owner-approved 2026-12-13 ("finish the timing-config rollout that already
// exists twice + surface all 3 hours in the Email Digests panel itself"). Two of the three
// catalog digests already have a real org_config-backed scheduled send-HOUR (daily, self-gated
// hourly — see eom-digest-send.mjs / weekly-cycle-digest-send.mjs's own hourGatePasses()):
//   - eom_digest's config/UI already existed (dispatch #217, EOM Dashboard's "⚙️ Scheduled send"
//     row) — this reuses the SAME loadEomDigestConfig/saveEomDigestConfig pair, same stored row,
//     so editing the hour here and editing it there can never disagree.
//   - weekly_cycle_digest's config existed ONLY on the send script's side (org_config key
//     'weekly_digest_config') with no browser read/write at all — src/lib/supabase.js's new
//     loadWeeklyDigestConfig/saveWeeklyDigestConfig (added in this same change) is that missing
//     half, same shape, so this panel is the FIRST place anyone can see or change it.
// platform_health_digest has no entry here on purpose — it has no org_config-backed hour at all
// (see email-digest-catalog.js's own comment on `configurableHour`); the panel renders its
// `fixedSchedule` text for that one instead of a picker.
const DIGEST_SCHEDULES = {
  eom_digest: {
    load: loadEomDigestConfig,
    save: (cfg, hourUtc) => saveEomDigestConfig({ levels: cfg?.levels, sendHourUtc: hourUtc }),
  },
  weekly_cycle_digest: {
    load: loadWeeklyDigestConfig,
    save: (cfg, hourUtc) => saveWeeklyDigestConfig({ sendHourUtc: hourUtc }),
  },
};
const HOURS = Array.from({ length: 24 }, (_, i) => i);

// Inline "⏰ Sends around" row — an hour <select> that auto-saves on change (no separate Save
// step, matching this panel's existing one-click Subscribe/Unsubscribe buttons rather than
// EOM Dashboard's own multi-field "Save schedule" button, since there's nothing else on this row
// to batch the save with). Shows a transient ✓/✗ status next to the picker, same pattern as the
// panel's own top-level save error line.
function ScheduleRow({ digestKey }) {
  const { useState, useEffect } = React;
  const { load, save } = DIGEST_SCHEDULES[digestKey];
  const [cfg, setCfg] = useState(null);     // real stored config, null while loading
  const [saving, setSaving] = useState(false);
  const [msg, setMsg] = useState('');

  useEffect(() => {
    let live = true;
    load().then(c => { if (live) setCfg(c); }).catch(() => { if (live) setCfg({ sendHourUtc: 23 }); });
    return () => { live = false; };
  }, [load]);

  const onChange = async (e) => {
    const hourUtc = Number(e.target.value);
    setCfg(prev => ({ ...prev, sendHourUtc: hourUtc })); // optimistic — picker reflects the pick immediately
    setSaving(true); setMsg('');
    const res = await save(cfg, hourUtc);
    setMsg(res.saved ? '✓' : `✗ ${res.error || 'not saved'}`);
    setSaving(false);
  };

  if (!cfg) return div({ style: { fontSize: '10.5px', color: 'var(--text3)' } }, 'Loading schedule…');
  return div({ style: { display: 'flex', alignItems: 'center', gap: 6, fontSize: '10.5px', color: 'var(--text3)' } },
    span(null, '⏰ Sends around'),
    h('select', {
      value: cfg.sendHourUtc, disabled: saving, onChange,
      style: { fontSize: '10.5px', background: 'var(--surf3)', color: 'var(--text)', border: '1px solid var(--bdr2)', borderRadius: 5, padding: '1px 4px' },
    }, HOURS.map(hUtc => h('option', { key: hUtc, value: hUtc }, utcHourToCtLabel(hUtc)))),
    saving ? span(null, 'Saving…') : (msg ? span({ style: { color: msg.startsWith('✓') ? '#4ade80' : 'var(--red)' } }, msg) : null),
  );
}

export function EmailDigestSubscriptionsPanel({ onClose }) {
  const { useState, useEffect } = React;
  const [subs, setSubs] = useState(null);    // Set of subscribed digest_keys, null = loading
  const [busyKey, setBusyKey] = useState(null);
  const [err, setErr] = useState('');

  useEffect(() => {
    let live = true;
    loadMyEmailDigestSubscriptions()
      .then(s => { if (live) setSubs(s); })
      .catch(e => { if (live) { setErr(String(e?.message || e)); setSubs(new Set()); } });
    return () => { live = false; };
  }, []);

  const toggle = async (key, next) => {
    setBusyKey(key); setErr('');
    const res = await setEmailDigestSubscription(key, next);
    if (res.saved) {
      setSubs(prev => { const n = new Set(prev); next ? n.add(key) : n.delete(key); return n; });
    } else {
      setErr(res.error || 'Could not save — try again.');
    }
    setBusyKey(null);
  };

  return h(ModalShell, {
    title: 'Email Digests',
    // InfoIcon lives in subtitle, never title -- see metric-lineage.js/store-analytics.js for why
    // (dispatch 2026-11-10 KB rollout).
    subtitle: h('span', null, 'Opt in to whichever scheduled reports you want emailed to you.', h(InfoIcon, { articleKey: 'email_digests_guide' })),
    icon: '📧',
    maxWidth: 520,
    onClose,
  },
    div({ style: { padding: '14px 18px', display: 'flex', flexDirection: 'column', gap: 10 } },
      subs === null && div({ style: { fontSize: '11px', color: 'var(--text3)' } }, 'Loading…'),
      err && div({ style: { fontSize: '11px', color: 'var(--red)' } }, err),
      subs !== null && EMAIL_DIGEST_CATALOG.length === 0
        && div({ style: { fontSize: '11px', color: 'var(--text3)' } }, 'No scheduled digests are configured yet.'),
      subs !== null && EMAIL_DIGEST_CATALOG.map(d => {
        const on = subs.has(d.key);
        const busy = busyKey === d.key;
        return div({
          key: d.key,
          style: {
            display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12,
            padding: '10px 12px', border: '.5px solid var(--bdr)', borderRadius: 8, background: 'var(--surf2)',
          },
        },
          div({ style: { minWidth: 0 } },
            div({ style: { fontSize: '12.5px', fontWeight: 700, color: 'var(--text)' } }, d.icon + ' ' + d.label),
            div({ style: { fontSize: '10.5px', color: 'var(--text3)', marginTop: 3, maxWidth: 340 } }, d.description),
            div({ style: { marginTop: 5 } },
              d.configurableHour
                ? h(ScheduleRow, { digestKey: d.key })
                : div({ style: { fontSize: '10.5px', color: 'var(--text3)' } }, '⏰ ' + (d.fixedSchedule || 'Schedule fixed.'))),
          ),
          btn({
            className: 'btn btn-sm', disabled: busy, style: { flexShrink: 0, fontWeight: 700,
              ...(on ? { background: 'var(--amber)', color: '#111', borderColor: 'var(--amber)' } : {}) },
            onClick: () => toggle(d.key, !on),
          }, busy ? '…' : (on ? '✓ Subscribed' : 'Subscribe')),
        );
      }),
      div({ style: { fontSize: '9.5px', color: 'var(--text3)', borderTop: '1px solid var(--bdr)', paddingTop: 8, marginTop: 2 } },
        'Sent to your account email. You can unsubscribe from any digest here at any time.'),
    ),
  );
}
