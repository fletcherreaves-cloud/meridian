// Time Off announcements: send as Alert and/or Email, simple formatting, and a matched count that
// only includes people with an account or a staged invite (owner asks, 2026-12-21).
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { parseInline, parseBlocks, hasFormatting, formatToHtml, formatToPlain } from '../engine/simple-format.js';
import { resolveAnnouncementAudience, stagedInviteMatcher } from '../engine/time-off-announcements.js';
import { buildEmailContent } from '../../supabase/functions/send-push/push-targets.js';

const read = p => readFileSync(resolve(__dirname, '..', '..', p), 'utf8');

describe('simple-format', () => {
  it('parses bold, italic and https links', () => {
    expect(parseInline('Hi **all** see *this* [form](https://example.com/a)')).toEqual([
      { t: 'text', v: 'Hi ' }, { t: 'b', children: [{ t: 'text', v: 'all' }] }, { t: 'text', v: ' see ' },
      { t: 'i', children: [{ t: 'text', v: 'this' }] },
      { t: 'text', v: ' ' }, { t: 'a', v: 'form', href: 'https://example.com/a' },
    ]);
  });
  it('never turns a non-https link into a link', () => {
    const toks = parseInline('[x](javascript:alert(1)) [y](http://plain.example)');
    expect(toks.every(t => t.t === 'text')).toBe(true);
    expect(formatToHtml('[x](javascript:alert(1))')).not.toContain('<a');
  });
  it('groups bullets and paragraphs', () => {
    const b = parseBlocks('Line one\nLine two\n\n- a\n* b\n\nEnd');
    expect(b.map(x => x.type)).toEqual(['p', 'ul', 'p']);
    expect(b[0].lines).toHaveLength(2);
    expect(b[1].items).toHaveLength(2);
  });
  it('escapes HTML in every renderer', () => {
    const html = formatToHtml('**<b>x</b>** <script>alert(1)</script>');
    expect(html).toContain('<strong>&lt;b&gt;x&lt;/b&gt;</strong>');
    expect(html).not.toContain('<script>');
  });
  it('plain text drops markers and keeps link targets', () => {
    expect(formatToPlain('**Note**: read [this](https://a.example)\n\n- one\n- two'))
      .toBe('Note: read this (https://a.example)\n\n• one\n• two');
  });
  it('hasFormatting is false for plain text', () => {
    expect(hasFormatting('Just a note.\nSecond line.')).toBe(false);
    expect(hasFormatting('- item')).toBe(true);
    expect(hasFormatting('a **b**')).toBe(true);
  });
});

describe('colors and highlight', () => {
  it('renders the fixed palette in email and strips it in plain text', () => {
    const html = formatToHtml('**{red:Closed}** Dec 25, ==bring your badge== {green:ok}');
    expect(html).toContain('<strong><span style="color:#c62828">Closed</span></strong>');
    expect(html).toContain('background:#fde68a');
    expect(html).toContain('<span style="color:#15803d">ok</span>');
    expect(formatToPlain('**{red:Closed}** ==note==')).toBe('Closed note');
    expect(hasFormatting('{blue:x}')).toBe(true);
    expect(hasFormatting('==x==')).toBe(true);
  });
  it('an unknown color or a style value is left as plain text', () => {
    expect(formatToHtml('{pink:x} {red;background:url(x):y}')).not.toContain('style="color');
    expect(parseInline('{pink:x}').every(t => t.t === 'text')).toBe(true);
  });
  it('escapes text inside colored spans', () => {
    expect(formatToHtml('{red:<img src=x>}')).toContain('&lt;img src=x&gt;');
  });
  it('composer has color swatches and a highlight button', () => {
    const view = read('src/views/time-off.js');
    expect(view).toContain("applyFormat(`color:${name}`)");
    expect(view).toContain("applyFormat('highlight')");
  });
});

describe('matched count = accounts + staged invites only', () => {
  const roster = [
    { key: 'a', personId: 'p1', name: 'Has Account', role: 'gm', loc: '3708', email: 'acct@example.com' },
    { key: 'b', personId: null, name: 'Staged By Email', role: 'manager', loc: '3708', email: 'staged@example.com' },
    { key: 'c', personId: null, name: 'Staged By Name', role: 'manager', loc: '3708', email: null },
    { key: 'd', personId: null, name: 'Roster Only', role: 'manager', loc: '3708', email: 'nobody@example.com' },
    { key: 'e', personId: null, name: 'Already Used', role: 'manager', loc: '3708', email: 'used@example.com' },
  ];
  const staged = [
    { email: 'STAGED@example.com', stagedName: null, consumedAt: null },
    { email: 'other@example.com', stagedName: 'staged  by name', consumedAt: null },
    { email: 'used@example.com', stagedName: null, consumedAt: '2026-12-20T00:00:00Z' },
  ];
  it('drops roster-only people nobody has staged', () => {
    const r = resolveAnnouncementAudience({ audienceType: 'bulk' }, { roster, stagedInvites: staged });
    expect(r.eligible.map(x => x.key)).toEqual(['a']);
    expect(r.noAccount.map(x => x.key)).toEqual(['b', 'c']);
    expect(r.matchedCount).toBe(3);
  });
  it('keeps the old behavior when no staged list is passed', () => {
    const r = resolveAnnouncementAudience({ audienceType: 'bulk' }, { roster });
    expect(r.matchedCount).toBe(5);
  });
  it('matcher ignores consumed invites', () => {
    const m = stagedInviteMatcher(staged);
    expect(m(roster[4])).toBe(false);
    expect(m(roster[1])).toBe(true);
  });
});

describe('email renders a formatted announcement', () => {
  it('uses payload.formattedBody when present, plain detail otherwise', () => {
    const base = { type: 'time_off', title: 'New announcement: Holidays', link: 'time-off' };
    const f = buildEmailContent({ ...base, detail: 'Closed\n\n• Dec 25', payload: { formattedBody: '**Closed**\n\n- Dec 25' } }, 'https://app.example');
    expect(f.html).toContain('<strong>Closed</strong>');
    expect(f.html).toContain('<li>Dec 25</li>');
    const p = buildEmailContent({ ...base, detail: 'Closed <b>' }, 'https://app.example');
    expect(p.html).toContain('Closed &lt;b&gt;');
    expect(p.html).toContain('Open Time Off');
  });
});

describe('wiring', () => {
  const lib = read('src/lib/supabase.js');
  const view = read('src/views/time-off.js');
  const gate = read('src/features/time-off-announcement-gate.js');
  it('send respects channels: splash rows only for alert, email-only rows hidden from the bell', () => {
    expect(lib).toMatch(/if \(sendAlert\) \{\s*const readRows/);
    expect(lib).toMatch(/inApp: sendAlert, email: sendEmail/);
    expect(lib).toMatch(/\.\.\.\(inApp \? \{\} : \{ dismissed_at:/);
    expect(lib).toMatch(/notifyPush: !!inApp, notifyEmail: !!email/);
  });
  it('bell gets plain text, email gets the formatted body', () => {
    expect(lib).toMatch(/detail: plain/);
    expect(lib).toMatch(/formattedBody: b/);
  });
  it('composer offers Alert and Email, passes channels and staged invites', () => {
    expect(view).toContain("['alert', 'Alert (in app)'], ['email', 'Email']");
    expect(view).toContain('channels: [...channels]');
    expect(view).toContain('h(AdminAnnouncementsTab, { roster: eligibleRoster, stagedInvites: pendingInvites })');
    expect(view).toMatch(/resolveAnnouncementAudience\(\{ audienceType, audienceValue \}, \{ roster, stagedInvites \}\)/);
  });
  it('splash renders formatting', () => {
    expect(gate).toContain('h(FormattedText, { text: current.body })');
  });
});

describe('Group picker uses the Users tab role pills', () => {
  it('a Dept. Mgr tier pill matches by job title, and office matches above-store rows', async () => {
    const { rolePillIds, rowMatchesRolePill } = await import('../engine/time-off.js');
    const { JOB_TIER } = await import('../engine/lifelenz-shift-jobs.js');
    const { rosterTierOf } = await import('../engine/time-off.js');
    const roster = [
      { key: 'g', personId: 'p1', name: 'Gina', role: 'gm', loc: '3708' },
      { key: 'o', personId: 'p2', name: 'Olive', role: 'office_staff', loc: '99999' },
    ];
    const ids = rolePillIds(roster);
    expect(ids[0]).toBe('office');
    expect(ids).toContain('gm');
    expect(rowMatchesRolePill(roster[1], 'office')).toBe(true);
    expect(rowMatchesRolePill(roster[0], 'office')).toBe(false);
    const r = resolveAnnouncementAudience({ audienceType: 'group', audienceValue: { roles: ['office'], locs: null } }, { roster });
    expect(r.eligible.map(x => x.key)).toEqual(['o']);
    // tier pill resolves through rosterTierOf, same as the Users tab
    const dmRow = roster.find(x => rosterTierOf(x) === JOB_TIER.DM);
    if (dmRow) expect(rowMatchesRolePill(dmRow, '__tier_dm__')).toBe(true);
  });
  it('composer builds pills from rolePillIds over reachable people', () => {
    const view = read('src/views/time-off.js');
    expect(view).toContain('const availableRoles = useMemo(() => rolePillIds(reachableRoster), [reachableRoster]);');
    expect(view).toContain('const presentRoles = useMemo(() => presentRolePillIds(listRows), [listRows]);');
  });
});
