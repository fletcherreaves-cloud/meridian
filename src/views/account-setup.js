// @ts-nocheck
// Account Setup -- the splash a brand-new sign-up (role `manager`, the DB default for every new account) sees until an
// admin assigns a real role and stores. Owner 2026-12-15: no Time Off until officially granted, no data panels --
// "just a splash page informing them their account is being set up."
//
// DELIBERATELY inert: no data tiles, no store names, no Supabase read or write, no effect that loads anything. It shows
// ONLY what the caller already holds in memory from the one profile fetch App.js makes at sign-in (name, email, the role's
// label/color). There is no org contact/support setting in this app (org_contact_directory is admin-only and is not read
// here), so the "who to contact" line is the generic one the owner approved: "your supervisor or the app owner".
//
// Two modes, same content:
//   standalone  -- App.js renders this INSTEAD of the real shell when this is the person's whole visible surface
//                  (panel-registry.js isRestrictedToAccountSetupOnly): a centered page with a Sign out button, no sidebar,
//                  no topbar, no Home -- there is nothing else this account can reach.
//   (default)   -- opened as a route (?panel=account-setup, admin preview) inside RoutePanelShell, panel contract's
//                  back/close button included.
import * as React from 'react';
import { RoutePanelShell } from '../components/ModalShell.js';
import { Avatar, Eyebrow, PageTitle, StatusPill } from '../components/PersonBadge.js';
import { SignOutBtn } from '../components/AuthGate.js';

const h = React.createElement;
const div = (p, ...c) => h('div', p, ...c);

export const ACCOUNT_SETUP_HEADLINE = 'Your account is being set up';
export const ACCOUNT_SETUP_BODY = 'An administrator is assigning your role and stores. You will get access to your panels as soon as that is done.';
export const ACCOUNT_SETUP_CONTACT = 'Questions? Ask your supervisor or the app owner.';

function Card({ name, email, roleLabel, roleColor }) {
  return div({ 'data-testid': 'account-setup-card', style: { maxWidth: 520, width: '100%', margin: '0 auto', background: 'var(--surf)', border: '.5px solid var(--bdr)', borderRadius: 12, padding: '22px 22px 18px', display: 'flex', flexDirection: 'column', gap: 16 } },
    div(null, h(Eyebrow, null, 'Account setup'), h(PageTitle, null, ACCOUNT_SETUP_HEADLINE)),
    div({ style: { fontSize: 14, color: 'var(--text2)', lineHeight: 1.55 } }, ACCOUNT_SETUP_BODY),
    div({ style: { display: 'flex', alignItems: 'center', gap: 12, padding: '12px 14px', background: 'var(--surf2)', border: '.5px solid var(--bdr)', borderRadius: 10 } },
      h(Avatar, { name: name || email || '?', color: roleColor, size: 40 }),
      div({ style: { flex: 1, minWidth: 0 } },
        div({ 'data-testid': 'account-setup-name', style: { fontSize: 14, fontWeight: 700, color: 'var(--text)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' } }, name || email || 'Your account'),
        email && name && email !== name ? div({ 'data-testid': 'account-setup-email', style: { fontSize: 12, color: 'var(--text3)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' } }, email) : null),
      roleLabel ? div({ style: { display: 'flex', flexDirection: 'column', alignItems: 'flex-end', gap: 3 } },
        div({ style: { fontSize: 10, color: 'var(--text3)', textTransform: 'uppercase', letterSpacing: '.05em' } }, 'Current role'),
        h(StatusPill, { label: roleLabel, tone: 'muted' })) : null),
    div({ 'data-testid': 'account-setup-contact', style: { fontSize: 12.5, color: 'var(--text3)' } }, ACCOUNT_SETUP_CONTACT));
}

export function AccountSetupPanel({ name, email, roleLabel, roleColor, standalone = false, onClose }) {
  const card = h(Card, { name, email, roleLabel, roleColor });
  if (standalone) {
    return div({ 'data-testid': 'account-setup-standalone', style: { minHeight: '100vh', display: 'flex', flexDirection: 'column', background: 'var(--bg)', color: 'var(--text)', fontFamily: 'var(--sans)' } },
      div({ style: { display: 'flex', justifyContent: 'flex-end', padding: '12px 16px' } }, h(SignOutBtn, null)),
      div({ style: { flex: 1, display: 'flex', alignItems: 'center', justifyContent: 'center', padding: '0 16px 48px' } }, card));
  }
  return h(RoutePanelShell, { title: 'Account Setup', icon: '⏳', onBack: onClose }, div({ style: { padding: '8px 0 24px' } }, card));
}
