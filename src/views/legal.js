// @ts-nocheck
// Terms of Use / Privacy Policy — bl-8 (2026-12-09). No in-app surface for either existed before
// this (checked: no 'privacy'/'terms' panel or route in panel-registry.js, per
// memory/plan-legal-ip-protection-2026-11-04.md §4). Source text mirrors legal/TERMS_OF_USE.md
// and legal/PRIVACY_POLICY.md verbatim (kept in sync by hand since legal text should change
// rarely and deliberately, never auto-generated from markdown at runtime) — see legal/README.md
// for the real status: first drafts, pending attorney review, not yet binding.
import * as React from 'react';
import { RoutePanelShell } from '../components/ModalShell.js';

const h = React.createElement;
const div = (p, ...c) => h('div', p, ...c);
const p = (p_, ...c) => h('p', p_, ...c);
const h3 = (p_, ...c) => h('h3', p_, ...c);
const strong = (...c) => h('strong', null, ...c);

const sectionStyle = { fontSize: 13, color: 'var(--text)', lineHeight: 1.6, marginBottom: 18 };
const headingStyle = { fontSize: 12, fontWeight: 800, letterSpacing: '.04em', textTransform: 'uppercase', color: 'var(--accent, var(--amber))', marginBottom: 6, marginTop: 20 };

function DraftBanner() {
  return div({
    style: {
      background: 'rgba(239,68,68,.08)', border: '.5px solid rgba(239,68,68,.3)', borderRadius: 8,
      padding: '12px 14px', fontSize: 12, color: 'var(--text)', lineHeight: 1.5, marginBottom: 20,
    },
  },
    strong('Draft — not yet reviewed by an attorney.'),
    ' This document is a first draft prepared to get this requirement started. It is not final,',
    ' not binding, and not legal advice. See ', h('code', null, 'legal/README.md'), ' in the',
    ' repository for status.');
}

function TermsOfUse() {
  return div(null,
    DraftBanner(),
    p(sectionStyle, 'These Terms of Use are an agreement between Meridian and each person or business granted an account to access the Service. By logging in or using the Service, you agree to these Terms.'),

    h3(headingStyle, 'What the Service is'),
    p(sectionStyle, 'Meridian is a restaurant-operations analytics platform. It aggregates data from third-party operational systems — LifeLenz (labor/scheduling), QSRSoft (sales, cost, service reporting), Guest Voice (customer satisfaction), PEAK and Propel (graded-visit/food-safety audits) — plus data you upload manually, into dashboards, reports, forecasts, and SAGE, an AI assistant built on Anthropic’s Claude.'),

    h3(headingStyle, 'Your data'),
    p(sectionStyle, 'Your operational data remains yours. We process it to provide the Service; we do not sell it or use it to train third-party AI models. If more than one organization ever uses Meridian, each organization’s data is isolated at the database level — one organization cannot access another’s data through any account, role, or feature.'),
    p(sectionStyle, 'Some data processed by the Service is about your employees, not about you — schedules, pay information, performance reviews, and similar records. You are responsible for having the right to share your employees’ data with us for this purpose.'),

    h3(headingStyle, 'SAGE and forecasts are advisory, not guarantees'),
    p(sectionStyle, strong('Nothing SAGE says, and no forecast, recommendation, score, or flagged exception anywhere in the Service, is a guarantee of any outcome.'), ' You are responsible for verifying anything you rely on for a real business decision.'),

    h3(headingStyle, 'No warranty; limitation of liability'),
    p(sectionStyle, 'The Service is provided “as is” and “as available,” without warranties of any kind. Meridian is built and maintained by a single developer without a formal support SLA, and is not liable for indirect, incidental, or consequential damages arising from your use of the Service.'),

    h3(headingStyle, 'Intellectual property'),
    p(sectionStyle, 'The Service — its source code, user interface, and forecasting methodology — is owned by Meridian. These Terms give you a limited license to use the Service for your own business operations; they do not transfer any ownership of the Service, its code, or its methodology to you.'),

    h3(headingStyle, 'Third-party services'),
    p(sectionStyle, 'The Service relies on Supabase (database/authentication), Vercel (hosting), Anthropic (the Claude API powering SAGE), Resend (transactional email), and the data-source vendors named above. We are not responsible for outages or errors originating at a third-party provider.'),

    h3(headingStyle, 'Termination'),
    p(sectionStyle, 'We may suspend or terminate your access at any time, with or without cause, including if we reasonably believe you have violated these Terms. You may stop using the Service at any time.'),

    p({ ...sectionStyle, fontSize: 11, color: 'var(--text3)', fontStyle: 'italic', marginTop: 24 },
      'This is a plain-language summary of the full draft Terms of Use. See legal/TERMS_OF_USE.md in the repository for the complete text, including clauses on data-on-termination and confidentiality between organizations.'),
  );
}

function PrivacyPolicy() {
  return div(null,
    DraftBanner(),
    p(sectionStyle, 'This Privacy Policy explains what information Meridian collects, how it’s used, and how it’s protected — covering both account holders (people who log in) and employees (people whose data flows through the Service because their employer uses it, who do not themselves have an account).'),

    h3(headingStyle, 'What we collect'),
    p(sectionStyle, strong('About account holders: '), 'name, email address, login activity, and your role/store assignment.'),
    p(sectionStyle, strong('About employees: '), 'scheduling and labor data, sales/cost/service metrics, customer feedback, graded-visit and food-safety audit results, pay-rate history, job-title changes, limited contact information (email and cell phone only), and performance review content, depending on which features your organization uses.'),
    p(sectionStyle, strong('We do not collect: '), 'Social Security numbers, dates of birth, home addresses, national origin, gender, marital status, or emergency-contact information, even where a connected source system offers to provide them — those fields are excluded by design, not filtered after the fact.'),

    h3(headingStyle, 'How we use it'),
    p(sectionStyle, 'To provide the Service — dashboards, reports, forecasting, coaching tools, and SAGE. We do not sell personal information, use it for advertising, or share it with other organizations using the Service.'),

    h3(headingStyle, 'Who we share it with'),
    p(sectionStyle, 'Operating the Service requires sharing data with Supabase, Vercel, Anthropic, Resend, and the data-source vendors your organization connects. Each receives only the data necessary to perform its function. We do not share data with any other third party except as required by law.'),

    h3(headingStyle, 'Security'),
    p(sectionStyle, 'Each organization’s data is isolated from every other’s at the database level. Access within an organization is further restricted by role. Authentication is passwordless (magic-link email). Database backups run daily.'),

    h3(headingStyle, 'Your rights'),
    p(sectionStyle, 'If you are an employee whose data is processed on your employer’s behalf, your primary point of contact for questions about your data is your employer. If you are an account holder, you may contact us directly about what data we hold about you.'),

    p({ ...sectionStyle, fontSize: 11, color: 'var(--text3)', fontStyle: 'italic', marginTop: 24 },
      'This is a plain-language summary of the full draft Privacy Policy. See legal/PRIVACY_POLICY.md in the repository for the complete text.'),
  );
}

export function LegalPanel({ onClose }) {
  const [tab, setTab] = React.useState('terms');

  return h(RoutePanelShell, {
    title: 'Terms & Privacy', icon: '📜', onBack: onClose,
    subtitle: h('span', null, 'What you’re agreeing to, and what we do with your data'),
  },
    div({ style: { maxWidth: 760, margin: '0 auto' } },
      div({ style: { display: 'flex', gap: 6, borderBottom: '.5px solid var(--bdr)', marginBottom: 20 } },
        ['terms', 'privacy'].map(t => h('button', {
          key: t,
          onClick: () => setTab(t),
          style: {
            background: 'none', border: 'none', cursor: 'pointer', padding: '8px 14px',
            fontSize: 12, fontWeight: 700, color: tab === t ? 'var(--accent, var(--amber))' : 'var(--text3)',
            borderBottom: tab === t ? '2px solid var(--accent, var(--amber))' : '2px solid transparent',
          },
        }, t === 'terms' ? 'Terms of Use' : 'Privacy Policy')),
      ),
      tab === 'terms' ? TermsOfUse() : PrivacyPolicy(),
    ),
  );
}
