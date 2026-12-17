// @ts-nocheck
// ── THE ONE CALL SITE for "what should I act on first" on the role front doors (card 6) ──────────────────────
// My Store Today (top 3) and the Patch front door (exceptions) both read their alert list through
// `useTopAlertsFor` below and nothing else, so switching to card 7's alert-quality list is a one-function change:
// when Wren's `topAlertsFor(scope, n)` lands, replace the body of `useTopAlertsFor` with a call to it (keep the
// return shape: an array of {id,title,detail,severity,icon,dollars,loc,nav,kind}) and delete the acknowledgement
// filter if card 7 does that itself.
//
// Until then this is the SAME feed the Home's "Needs You Today" tile reads (useAttentionFeed, scoped to the stores
// passed in) with the same dismissals applied, so a front door never shows something Home has dismissed.
import * as React from 'react';
import { useAttentionFeed } from './attention-now.js';
import { partitionAcked, ATTENTION_ACK_SETTING_KEY } from '../engine/swing-feed.js';
import { loadUserSetting } from '../lib/supabase.js';

export function useTopAlertsFor({ ds, stores, dateRange }, n = 3) {
  const feed = useAttentionFeed({ ds, stores, dateRange, max: 20 });
  const [acks, setAcks] = React.useState({});
  React.useEffect(() => {
    let live = true;
    Promise.resolve(loadUserSetting(ATTENTION_ACK_SETTING_KEY)).then(v => { if (live && v && typeof v === 'object') setAcks(v); }).catch(() => {});
    return () => { live = false; };
  }, []);
  const keyFn = React.useCallback(item => (item && item.id) || '', []);
  const { pending } = React.useMemo(() => partitionAcked(feed, acks, keyFn), [feed, acks, keyFn]);
  return React.useMemo(() => pending.slice(0, n), [pending, n]);
}
