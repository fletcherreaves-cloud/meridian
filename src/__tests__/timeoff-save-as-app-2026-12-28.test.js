// @vitest-environment happy-dom
// @ts-nocheck
// 2026-12-28: invite wording and the save-as-an-app steps, and the name and icon the saved app gets.
import { describe, it, expect } from 'vitest';
import { readFileSync, existsSync } from 'node:fs';
import { magicLinkEmail } from '../../supabase/functions/_shared/invite-email.js';
import { nameHomeScreenAppTimeOff } from '../lib/home-screen-name.js';

const mail = (o = {}) => magicLinkEmail({ timeOffOnly: true, firstName: 'Dee', url: 'https://x/y', code: '123456', ...o }).html;

describe('Time Off invite email', () => {
  it('says what Time Off is for, in the owner\'s words', () => {
    expect(mail()).toContain('track planned vacations, and manage and request PTO and holidays');
  });
  it('invites and reminders carry the iPhone and Android steps; a later sign-in email and the full app email do not', () => {
    for (const html of [mail(), mail({ reminder: true })]) {
      expect(html).toContain('iPhone (Safari)'); expect(html).toContain('Android (Chrome)');
      expect(html.indexOf('Sign in to Time Off')).toBeLessThan(html.indexOf('Add to Home Screen'));
      expect(html).not.toMatch(/meridian/i);
    }
    expect(mail({ saveSteps: false })).not.toContain('Add to Home Screen');
    expect(mail({ timeOffOnly: false })).not.toContain('Add to Home Screen');
  });
});

describe('the saved app', () => {
  it('is named Time Off with its own icon on iPhone and Android', () => {
    const doc = new DOMParser().parseFromString(readFileSync('index.html', 'utf8'), 'text/html');
    nameHomeScreenAppTimeOff(doc);
    expect(doc.title).toBe('Time Off');
    expect(doc.querySelector('meta[name="apple-mobile-web-app-title"]').getAttribute('content')).toBe('Time Off');
    const icons = [...doc.querySelectorAll('link[rel="apple-touch-icon"]')].map(l => l.getAttribute('href'));
    expect(icons.length).toBeGreaterThan(0);
    const manifestPath = doc.querySelector('link[rel="manifest"]').getAttribute('href');
    const m = JSON.parse(readFileSync('public' + manifestPath, 'utf8'));
    expect(m.short_name).toBe('Time Off'); expect(JSON.stringify(m)).not.toMatch(/meridian/i);
    for (const f of [...icons, ...m.icons.map(i => i.src)]) expect(existsSync('public' + f)).toBe(true);
  });
  it('App uses it in the Time Off only startup', () => {
    const src = readFileSync('src/app/App.js', 'utf8');
    const at = src.indexOf('nameHomeScreenAppTimeOff();');
    expect(at).toBeGreaterThan(src.lastIndexOf('if (!LEAN || !supabase) return;', at));
    expect(src.lastIndexOf('if (!LEAN || !supabase) return;', at)).toBeGreaterThan(0);
  });
});

describe('the same steps in the Help guide', () => {
  it('walks through each phone one tap at a time, for everyone', async () => {
    const { KB_ARTICLES } = await import('../engine/knowledge-base.js');
    const d = KB_ARTICLES.timeoff_employee_guide.detail, part = d.slice(d.indexOf('### 2.'), d.indexOf('### 3.'));
    expect(part).toMatch(/Sign in first.*iPhone \(use Safari\).*Share button.*Add to Home Screen.*Tap \*\*Add\*\*.*Android \(use Chrome\).*three dots.*Add to Home screen.*Install/s);
  });
});
