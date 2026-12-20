// @ts-nocheck
// 2026-12-19 (owner: "as simple as humanly possible ... allow for selecting waves by group/patch as well or store"):
// staged invites are sent from the Users panel, one at a time or as a wave = the staged, not-yet-emailed rows the
// current filters show. Both paths use src/lib/staged-invite-send.js, which never changes the staged setup.
import { describe, it, expect, vi, beforeEach } from 'vitest';

const sendInviteLink = vi.fn();
const markPendingInviteSent = vi.fn();
const savePanelAccessOverridesBatch = vi.fn();
const grantTimeOffAdmin = vi.fn();
vi.mock('../lib/invite-send.js', () => ({ sendInviteLink: (...a) => sendInviteLink(...a) }));
vi.mock('../lib/supabase.js', () => ({
  markPendingInviteSent: (...a) => markPendingInviteSent(...a),
  savePanelAccessOverridesBatch: (...a) => savePanelAccessOverridesBatch(...a),
  grantTimeOffAdmin: (...a) => grantTimeOffAdmin(...a),
}));
vi.mock('../lib/profile-tenant.js', () => ({ tenantNote: () => '' }));

const { sendStagedInvite, sendStagedInvites } = await import('../lib/staged-invite-send.js');
const { stagedInviteWave } = await import('../engine/time-off.js');

const fakeSb = (profileId = 'p-new') => ({ from: () => ({ select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: profileId ? { id: profileId } : null }) }) }) }) });

beforeEach(() => {
  sendInviteLink.mockReset().mockResolvedValue({ error: null });
  markPendingInviteSent.mockReset().mockResolvedValue();
  savePanelAccessOverridesBatch.mockReset().mockResolvedValue({ error: null });
  grantTimeOffAdmin.mockReset().mockResolvedValue({ error: null });
});

describe('sendStagedInvite', () => {
  it('sends with the staged access type and name, marks it sent, and applies the Time Off only panel lock', async () => {
    const r = await sendStagedInvite(fakeSb(), { email: 'Dee@X.com', accessType: 'timeoff_only', stagedName: 'Dee Dept' }, { pauseMs: 0 });
    expect(r.ok).toBe(true);
    expect(sendInviteLink).toHaveBeenCalledWith(expect.anything(), 'dee@x.com', expect.objectContaining({ accessType: 'timeoff_only', name: 'Dee Dept' }));
    expect(markPendingInviteSent).toHaveBeenCalledWith('dee@x.com');
    const rows = savePanelAccessOverridesBatch.mock.calls[0][1];
    expect(rows.some(x => x.panel_id === '__timeoff_only__' && x.scope_id === 'p-new')).toBe(true);
  });
  it('a full-access invite skips the lock', async () => {
    await sendStagedInvite(fakeSb(), { email: 'a@x.com', accessType: 'full' }, { pauseMs: 0 });
    expect(sendInviteLink.mock.calls[0][2].accessType).toBeUndefined();
    expect(savePanelAccessOverridesBatch).not.toHaveBeenCalled();
  });
  // 2026-12-20: Invite from Employee Roster and + Add User Manually stage a Time Off Admin grant on the invite instead of
  // granting it at once; handle_new_user does not apply grant_admin, so the send from Users has to.
  it('a staged Time Off Admin / Super Admin is granted once the account exists', async () => {
    const r = await sendStagedInvite(fakeSb('p-adm'), { email: 'adm@x.com', accessType: 'timeoff_only', grantAdmin: true, superAdmin: true }, { pauseMs: 0 });
    expect(grantTimeOffAdmin).toHaveBeenCalledWith({ personId: 'p-adm', superAdmin: true });
    expect(r.msg).toContain('Time Off Super Admin granted.');
  });
  it('no staged grant, no Time Off Admin call', async () => {
    await sendStagedInvite(fakeSb(), { email: 'a@x.com', accessType: 'timeoff_only' }, { pauseMs: 0 });
    expect(grantTimeOffAdmin).not.toHaveBeenCalled();
  });
  it('a staged grant whose account has not shown up yet says so instead of failing silently', async () => {
    const r = await sendStagedInvite(fakeSb(null), { email: 'adm@x.com', accessType: 'full', grantAdmin: true }, { pauseMs: 0 });
    expect(grantTimeOffAdmin).not.toHaveBeenCalled();
    expect(r.msg).toContain('Grant Time Off Admin from their Users row');
  });
  it('a refused send is reported and not marked sent', async () => {
    sendInviteLink.mockResolvedValue({ error: { message: 'Forbidden' } });
    const r = await sendStagedInvite(fakeSb(), { email: 'a@x.com', accessType: 'timeoff_only' }, { pauseMs: 0 });
    expect(r).toEqual({ ok: false, msg: 'Could not send: Forbidden' });
    expect(markPendingInviteSent).not.toHaveBeenCalled();
  });
});

describe('sendStagedInvites (a wave)', () => {
  it('sends each one in order and reports progress and totals', async () => {
    sendInviteLink.mockImplementation(async (_sb, email) => email === 'bad@x.com' ? { error: { message: 'nope' } } : { error: null });
    const progress = [];
    const out = await sendStagedInvites(fakeSb(), [{ email: 'a@x.com' }, { email: 'bad@x.com' }, { email: 'c@x.com' }], { pauseMs: 0, onProgress: p => progress.push(p) });
    expect(out.sent).toBe(2);
    expect(out.failed).toBe(1);
    expect(out.results['bad@x.com'].ok).toBe(false);
    expect(progress.at(-1)).toEqual({ done: 3, total: 3, sent: 2, failed: 1 });
  });
});

describe('stagedInviteWave', () => {
  it('is the staged rows in view that have an email and have not been emailed yet', () => {
    const rows = [
      { key: 'a', staged: true, email: 'a@x.com', invitedAt: null },
      { key: 'b', staged: true, email: 'b@x.com', invitedAt: '2026-12-19T00:00:00Z' },
      { key: 'c', staged: false, personId: 'p', email: 'c@x.com' },
      { key: 'd', staged: true, email: '' },
    ];
    expect(stagedInviteWave(rows).map(r => r.key)).toEqual(['a']);
  });
});
