// @ts-nocheck
// The weekly coverage email's two settings survive a save + reload through the real data layer, and a database that does
// not have the new columns yet still loads with the defaults.
import { describe, it, expect, vi } from 'vitest';
const st = vi.hoisted(() => ({ row: null }));
vi.mock('../lib/supabase.js', () => ({
  writeTimeOffAuditLog: async () => {},
  supabase: {
    auth: { getUser: async () => ({ data: { user: { id: 'u1' } } }) },
    from: () => ({
      select: () => ({ eq: () => ({ limit: async () => ({ data: st.row ? [st.row] : [], error: null }) }) }),
      upsert: async (row) => { st.row = { ...row }; return { error: null }; },
    }),
  },
}));
import { loadCommSettings, saveCommSettings } from '../lib/time-off-comms-data.js';

describe('weekly coverage email settings', () => {
  it('round-trips the low-balance line (typed as text) and the extra people', async () => {
    await saveCommSettings({ remindersEnabled: true, reminderDays: [4], summaryEnabled: true, summaryRecipientIds: [], lowBalanceDays: '2.5', coverageExtraRecipientIds: ['a', 'a', null] });
    expect(st.row).toMatchObject({ low_balance_days: 2.5, coverage_extra_recipient_ids: ['a'] });
    expect((await loadCommSettings()).settings).toMatchObject({ lowBalanceDays: 2.5, coverageExtraRecipientIds: ['a'] });
  });
  it('defaults when the columns are missing', async () => {
    st.row = { reminders_enabled: true, reminder_days: [4, 2, 0], summary_enabled: true, summary_recipient_ids: [] };
    expect((await loadCommSettings()).settings).toMatchObject({ lowBalanceDays: 1, coverageExtraRecipientIds: [] });
  });
});
