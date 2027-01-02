// @ts-nocheck
// Time Off forced-announcement splash (owner ask, live, 2026-12-12) -- the GUARANTEED-delivery
// half of the ask: "minimally a splash screen or somehow forced way to show the message when
// logging in." Rendered by App.js as an early return, same tier as its `!identityResolved` gate
// and its `timeOffOnlyRestricted` MinimalTimeOffShell branch -- BEFORE either real shell mounts,
// so it blocks a full-access user and a Time-Off-only locked account identically. See App.js's own
// call site for exactly where in the render sequence this sits and why.
//
// Genuinely unclosable: ModalShell's `hideClose` (added alongside this file) drops the '✕'
// button, `closeOnBackdrop` is left at its default `false` (no backdrop-dismiss), and this
// component renders no showX state for App.js's universal Escape hatch to reset -- so Escape is a
// no-op here, not a bypass. The only way out is the explicit "I've read this" button, which
// acknowledges the CURRENT announcement and advances to the next pending one, if any -- the app
// proceeds only once the whole queue is empty.
import * as React from 'react';
import { ModalShell } from '../components/ModalShell.js';
import { FormattedText } from '../components/FormattedText.js';
import { acknowledgeTimeOffAnnouncement } from '../lib/supabase.js';

const h = React.createElement;
const div = (p, ...c) => h('div', p, ...c);
const btn = (p, ...c) => h('button', p, ...c);

// `announcements`: loadPendingTimeOffAnnouncements()'s output, oldest-delivered-first (that
// function's own ordering) -- shown one at a time in that order, not all at once, so a person with
// several pending messages reads them as a short sequence rather than a wall of text.
// `onAcknowledged(readId)`: called after a successful (or failed-but-advanced, see below) write,
// so the CALLER owns removing it from its own pending-state array -- this component holds no
// state of its own beyond "which one am I showing" / "is the write in flight."
export function TimeOffAnnouncementGate({ announcements, onAcknowledged }) {
  const [busy, setBusy] = React.useState(false);
  const list = Array.isArray(announcements) ? announcements : [];
  if (!list.length) return null;
  const current = list[0];

  const acknowledge = async () => {
    if (busy) return;
    setBusy(true);
    // Never leaves the viewer stuck on a failed write -- a FORCED gate's safe failure direction is
    // "this announcement comes back next login" (loadPendingTimeOffAnnouncements will re-resolve
    // it as still-pending), not "the app is now permanently unusable because one network call
    // failed." acknowledgeTimeOffAnnouncement() already never throws; this still advances the
    // local queue either way so a transient failure doesn't wedge this session.
    await acknowledgeTimeOffAnnouncement(current.readId).catch(() => {});
    setBusy(false);
    onAcknowledged?.(current.readId);
  };

  return h(ModalShell, {
    title: current.title,
    subtitle: list.length > 1 ? `Message 1 of ${list.length} -- read each to continue` : `From ${current.fromName || 'Time Off'}`,
    icon: '📣',
    hideClose: true,
    closeOnBackdrop: false,
    onClose: () => {}, // never reachable (no close button, no backdrop-dismiss) -- present only
                        // because ModalShell's other internals assume a callable onClose exists.
    zIndex: 5000, // above every other modal (ModalShell's own Z.alert=500) -- this has to win over
                  // literally anything else that could be open the moment it resolves as pending.
    footer: div({ style: { display: 'flex', justifyContent: 'flex-end' } },
      btn({
        onClick: acknowledge, disabled: busy,
        style: {
          padding: '10px 22px', borderRadius: 8, border: 'none',
          background: 'var(--accent,#f5bc00)', color: '#000', fontWeight: 700, fontSize: 13,
          cursor: busy ? 'default' : 'pointer', opacity: busy ? .7 : 1,
        },
      }, busy ? 'Working…' : "I've read this"),
    ),
  },
    div({ style: { padding: 18, fontSize: 13.5, color: 'var(--text)', lineHeight: 1.5 } },
      h(FormattedText, { text: current.body })),
  );
}
