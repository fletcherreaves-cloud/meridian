// @ts-nocheck
// Terms of Use / Privacy Policy — bl-8 (2026-12-09). No in-app surface for either existed before
// this (checked: no 'privacy'/'terms' panel or route in panel-registry.js, per
// memory/plan-legal-ip-protection-2026-11-04.md §4).
//
// Owner decision, 2026-12-10: TERMS_OF_USE.md and PRIVACY_POLICY.md are live and binding, not
// drafts -- see legal/README.md. This panel's own hand-written summary used to carry a SEPARATE,
// hardcoded "Draft -- not reviewed by an attorney... not binding" banner that was never sourced
// from the .md files and had drifted out of sync with the 2026-12-10 decision the moment the .md
// files themselves were edited to remove it. Removed here too, for the same reason.
//
// Owner, same date: "the .md file references, we will need those accessible. no user will have
// access to that data." -- true before this change: the summary below ended with "See
// legal/TERMS_OF_USE.md in the repository for the complete text," and no signed-in user of the
// deployed app has any way to reach a file in the GitHub repository. Fixed by importing the real
// .md text at build time (Vite's `?raw` import of a file outside src/ -- legal/ is a sibling of
// src/ under the repo root, which is Vite's default project root, so this is a normal relative
// import, not a fetch) and rendering the complete text in an expandable "Read the full ..." panel
// below the summary -- the summary stays the fast, plain-language read (CLAUDE.md's "Voice by
// role" standing rule); the full real document is now one click away for anyone who wants the
// complete clauses (data-on-termination, confidentiality, sub-processors, etc.) the summary only
// gestures at. renderLegalMarkdown() below handles exactly the markdown constructs these two
// documents use (# / ## headings, --- rule, - bullet lists, **bold**/`code` inline spans, and a
// leading *italic* effective-date line) -- a bounded, hand-written renderer, not a general
// markdown library, since these documents' structure is simple and fixed and a full parser would
// be a much bigger dependency for no real benefit here.
import * as React from 'react';
import { RoutePanelShell } from '../components/ModalShell.js';
import termsRaw from '../../legal/TERMS_OF_USE.md?raw';
import privacyRaw from '../../legal/PRIVACY_POLICY.md?raw';

const h = React.createElement;
const div = (p, ...c) => h('div', p, ...c);
// `p`/`h3` take a STYLE object and wrap it under `style` themselves -- the original version of
// this file passed the style object straight through as the element's props (`h('p', sty, ...)`),
// which puts `fontSize`/`color`/`lineHeight`/`marginBottom` etc. on the DOM node as raw,
// unrecognized attributes instead of as CSS: none of it ever actually styled anything, and it's
// the exact same class of bug `PillIcon`'s `flexShrink` prop had (fixed separately, same day).
// A call site that needs a React `key` (anything produced inside a .map(), i.e. only inside
// renderLegalMarkdown below) uses `h('p', {key, style}, ...)` directly instead of this shorthand.
const p = (sty, ...c) => h('p', { style: sty }, ...c);
const h3 = (sty, ...c) => h('h3', { style: sty }, ...c);
const strong = (...c) => h('strong', null, ...c);

const sectionStyle = { fontSize: 13, color: 'var(--text)', lineHeight: 1.6, marginBottom: 18 };
const headingStyle = { fontSize: 12, fontWeight: 800, letterSpacing: '.04em', textTransform: 'uppercase', color: 'var(--accent, var(--amber))', marginBottom: 6, marginTop: 20 };

// Splits inline `**bold**` and `` `code` `` spans out of a line of text, in document order.
// Anything else passes through as plain text. Scoped to exactly these two inline forms because
// that's all TERMS_OF_USE.md/PRIVACY_POLICY.md actually use (checked directly, not assumed).
function renderInline(text, keyPrefix) {
  const parts = text.split(/(\*\*[^*]+\*\*|`[^`]+`)/g).filter(s => s !== '');
  return parts.map((part, i) => {
    const key = keyPrefix + '-' + i;
    if (part.startsWith('**') && part.endsWith('**')) return h('strong', { key }, part.slice(2, -2));
    if (part.startsWith('`') && part.endsWith('`')) return h('code', { key }, part.slice(1, -1));
    return part;
  });
}

// Renders the real .md text in full. Blocks are split on blank lines, then classified by their
// first line -- headings, a horizontal rule, a bullet list (every line in the block starts with
// "- ", wrapped continuation lines folded into the item they follow), or a plain paragraph (lines
// joined with a space to undo the source file's own line wrapping). A paragraph that is itself
// wrapped start-to-end in a single '*...*' (never '**') renders as the document's own italic
// effective-date notice, not a heading.
export function renderLegalMarkdown(raw) {
  const blocks = raw.trim().split(/\n\s*\n/);
  return blocks.map((block, bi) => {
    const lines = block.split('\n').map(l => l.trimEnd());
    const first = lines[0].trim();
    const key = 'b' + bi;

    if (first.startsWith('# ')) return h('h2', { key, style: { fontSize: 18, fontWeight: 900, margin: '0 0 12px', color: 'var(--text)' } }, first.slice(2));
    if (first.startsWith('## ')) return h('h3', { key, style: headingStyle }, lines.map(l => l.trim()).join(' ').replace(/^##\s*/, ''));
    if (first === '---') return h('hr', { key, style: { border: 'none', borderTop: '.5px solid var(--bdr)', margin: '16px 0' } });

    if (lines.every(l => l.trim().startsWith('- ') || (l.trim() && !l.trim().startsWith('- ')))) {
      // A list block: every line either starts a new item ("- ") or continues the previous one.
      if (first.startsWith('- ')) {
        const items = [];
        for (const l of lines) {
          const t = l.trim();
          if (t.startsWith('- ')) items.push(t.slice(2));
          else if (items.length) items[items.length - 1] += ' ' + t;
        }
        return h('ul', { key, style: { ...sectionStyle, margin: '0 0 18px', paddingLeft: 20 } },
          items.map((item, ii) => h('li', { key: ii, style: { marginBottom: 6 } }, renderInline(item, key + '-' + ii))));
      }
    }

    const joined = lines.map(l => l.trim()).join(' ');
    if (joined.startsWith('*') && joined.endsWith('*') && !joined.startsWith('**')) {
      return h('p', { key, style: { ...sectionStyle, fontStyle: 'italic', color: 'var(--text3)' } }, renderInline(joined.slice(1, -1), key));
    }
    return h('p', { key, style: sectionStyle }, renderInline(joined, key));
  });
}

function FullTextToggle({ label, raw }) {
  const [open, setOpen] = React.useState(false);
  return div({ style: { marginTop: 20, borderTop: '.5px solid var(--bdr)', paddingTop: 16 } },
    h('button', {
      onClick: () => setOpen(o => !o),
      style: {
        background: 'none', border: '.5px solid var(--bdr)', borderRadius: 8, cursor: 'pointer',
        padding: '8px 14px', fontSize: 12, fontWeight: 700, color: 'var(--accent, var(--amber))',
      },
    }, open ? 'Hide full text ▲' : `Read the full ${label} →`),
    open && div({ style: { marginTop: 16 } }, renderLegalMarkdown(raw)),
  );
}

function TermsOfUse() {
  return div(null,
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

    h('div', { style: { marginTop: 24 } }, h(FullTextToggle, { label: 'Terms of Use', raw: termsRaw })),
  );
}

function PrivacyPolicy() {
  return div(null,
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

    h('div', { style: { marginTop: 24 } }, h(FullTextToggle, { label: 'Privacy Policy', raw: privacyRaw })),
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
