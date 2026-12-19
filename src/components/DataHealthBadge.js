// @ts-nocheck
// ── Data health badge (card req-1797373938001) ─────────────────────────────────────────────
// Eager, deliberately tiny: a StatusPill + a click target. Everything heavy (the decision logic,
// which pulls in the SAGE tool's summarizeDataHealth, the claude_data_health read, and the popover)
// is a dynamic import, so the entry chunk only pays for this shell. Rules live in
// src/engine/data-health-badge.js; this file only wires them to the screen.
import * as React from 'react';
import { StatusPill } from './PersonBadge.js';

const h = React.createElement;
const Popover = React.lazy(() => import('./DataHealthPopover.js'));
const REFRESH_MS = 10 * 60 * 1000;

export function DataHealthBadge({ ds, role, onNav }) {
  const [core, setCore] = React.useState(null);
  const [rows, setRows] = React.useState(null);   // null = read not finished yet
  const [uploads, setUploads] = React.useState([]);
  const [open, setOpen] = React.useState(false);
  const [rect, setRect] = React.useState(null);
  const btnRef = React.useRef(null);

  React.useEffect(() => {
    let live = true;
    let timer = null;
    const load = async () => {
      try {
        const [engine, db] = await Promise.all([import('../engine/data-health-badge.js'), import('../lib/supabase.js')]);
        if (!live) return;
        setCore(engine);
        const since = engine.lastBusinessDays(new Date(), 14).slice(-1)[0];
        const got = await db.loadClaudeDataHealthRows(since);
        let ups = [];
        // Only a yellow row for today can use upload stamps; a failed read just leaves the badge amber.
        if (Array.isArray(got) && engine.needsUploadCheck(got) && typeof db.loadUploadArrivals === 'function') {
          try { ups = (await db.loadUploadArrivals()) || []; } catch { ups = []; }
        }
        if (live) { setUploads(ups); setRows(Array.isArray(got) ? got : []); }
      } catch { if (live) setRows([]); }   // badge falls back to the app's own check
    };
    load();
    timer = setInterval(load, REFRESH_MS);
    return () => { live = false; clearInterval(timer); };
  }, []);

  const badge = React.useMemo(() => (core && rows ? core.computeBadge({ ds, rows, uploads }) : null), [core, rows, ds, uploads]);
  if (!badge) return null;

  const toggle = () => {
    if (!open && btnRef.current) setRect(btnRef.current.getBoundingClientRect());
    setOpen(o => !o);
  };
  return h('span', { 'data-data-health': badge.status, style: { display: 'inline-flex', flexShrink: 0 } },
    h('button', {
      ref: btnRef, type: 'button', onClick: toggle, 'aria-haspopup': 'dialog', 'aria-expanded': open,
      'aria-label': 'Data health: ' + badge.label,
      style: { background: 'none', border: 0, padding: 0, cursor: 'pointer', display: 'inline-flex' },
    }, h(StatusPill, { label: badge.label, tone: badge.tone })),
    open && h(React.Suspense, { fallback: null },
      h(Popover, { badge, rect, role, onNav, onClose: () => setOpen(false), anchorRef: btnRef })),
  );
}
