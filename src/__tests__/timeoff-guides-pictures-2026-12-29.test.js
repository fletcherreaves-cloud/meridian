// @ts-nocheck
// @vitest-environment happy-dom
// Owner, 2026-12-29: pictures in the Time Off guides, a troubleshooting section, and PDFs to attach to emails.
import { describe, it, expect, vi, afterEach } from 'vitest';
import { existsSync, readFileSync, statSync } from 'node:fs';

globalThis.IS_REACT_ACT_ENVIRONMENT = true;
const { calls } = vi.hoisted(() => ({ calls: { images: [], saved: [], text: [] } }));
vi.mock('../lib/jspdf-lazy.js', () => ({ loadJsPDF: async () => ({ jsPDF: class {
  constructor() { this.internal = { pageSize: { getWidth: () => 612, getHeight: () => 792 } }; this.n = 1; }
  setFont() {} setFontSize() {} setTextColor() {} setDrawColor() {} line() {} circle() {} rect() {} setPage() {}
  addPage() { this.n += 1; } getNumberOfPages() { return this.n; }
  splitTextToSize(t) { return [t]; } text(t) { calls.text.push(String(t)); }
  getImageProperties() { return { width: 780, height: 1000 }; }
  addImage(d, type, x, y, w, ht) { calls.images.push({ d, type, x, y, w, h: ht }); }
  save(f) { calls.saved.push(f); }
} }) }));

// The test setup loads the Knowledge Base before the mock above exists, so load fresh copies that use it.
vi.resetModules();
const { createElement: h, act } = await import('react');
const { createRoot } = await import('react-dom/client');
const { KB_ARTICLES, InfoCard } = await import('../engine/knowledge-base.js');
const { parseGuidePicture, kbDetailToHtml, kbArticlePrintHtml, exportKbArticlePdf } = await import('../utils/kb-article-export.js');

const GUIDES = ['timeoff_employee_guide', 'timeoff_approving_guide'];
const pics = key => KB_ARTICLES[key].detail.split('\n').map(parseGuidePicture).filter(Boolean);
let root, box;
const mount = async el => { box = document.createElement('div'); document.body.appendChild(box); root = createRoot(box); await act(async () => root.render(el)); return box; };
afterEach(async () => { if (root) await act(async () => root.unmount()); root = null; document.body.innerHTML = ''; calls.images.length = calls.saved.length = calls.text.length = 0; vi.unstubAllGlobals(); });
const serve = ok => vi.stubGlobal('fetch', vi.fn(async () => ({ ok, headers: { get: () => 'image/jpeg' }, arrayBuffer: async () => new ArrayBuffer(4) })));

describe('guide pictures', () => {
  it('only accepts our own /guide/ pictures', () => {
    expect(parseGuidePicture('![A](/guide/home.jpg)')).toEqual({ caption: 'A', src: '/guide/home.jpg' });
    for (const bad of ['![A](https://x.com/a.jpg)', '![A](/guide/../a.jpg)', '![A](//x/guide/a.jpg)', 'see ![A](/guide/home.jpg)', '']) expect(parseGuidePicture(bad)).toBeNull();
  });

  it.each(GUIDES)('%s: every picture exists, is small, and has a caption', key => {
    expect(pics(key).length).toBeGreaterThanOrEqual(3);
    for (const p of pics(key)) {
      const f = new URL('../../public' + p.src, import.meta.url);
      expect(existsSync(f), p.src).toBe(true);
      expect(statSync(f).size).toBeLessThan(120 * 1024);
      expect(p.caption.length).toBeGreaterThan(8);
    }
  });

  it.each(GUIDES)('%s: has troubleshooting, and never names Meridian or an address', key => {
    expect(KB_ARTICLES[key].detail).toContain('### If something goes wrong');
    expect(JSON.stringify(KB_ARTICLES[key])).not.toMatch(/Meridian|@/);
  });

  it('the employee guide does not tell anyone to request vacation, which the form refuses while locked', () => {
    const d = KB_ARTICLES.timeoff_employee_guide.detail;
    expect(d).toContain('Pick **PTO** or **Holiday**');
    expect(d).toContain('**Vacation** is planned ahead');
  });

  it('covers a store with no approver, the way the request form words it', () => {
    const form = readFileSync('src/views/time-off.js', 'utf8');
    expect(form).toContain('No approver is set up for your store yet. You can still send it; a Time Off admin will review it.');
    expect(KB_ARTICLES.timeoff_employee_guide.detail).toContain('**It says no approver is set up for my store**\n- Send the request anyway. A Time Off admin will review it.');
  });

  it('the button names in the guide match the screens', () => {
    const src = ['../views/time-off.js', '../components/AuthGate.js'].map(f => readFileSync(new URL(f, import.meta.url), 'utf8')).join('');
    for (const s of ['Set Password & Enter', '+ Request Time Off', 'Submit request', 'Sign in with an email code', 'Email me a code', 'Forgot password?', 'Contact Us']) {
      expect(src, s).toContain(s);
      expect(KB_ARTICLES.timeoff_employee_guide.detail, s).toContain(s);
    }
  });
});

describe('where the pictures show', () => {
  it.each(GUIDES)('%s: on the card, side by side when consecutive, with no raw picture text', async key => {
    const c = await mount(h(InfoCard, { article: KB_ARTICLES[key], onClose: () => {} }));
    expect([...c.querySelectorAll('[data-guide-pictures] img')].map(i => i.getAttribute('src'))).toEqual(pics(key).map(p => p.src));
    expect([...c.querySelectorAll('[data-guide-pictures] img')].every(i => i.alt)).toBe(true);
    expect(c.textContent).not.toContain('](/guide');
    expect(Math.max(...[...c.querySelectorAll('[data-guide-pictures]')].map(r => r.querySelectorAll('img').length))).toBe(2);
  });

  it('in Print, inside a closed row', () => {
    const html = kbDetailToHtml('a\n![One](/guide/home.jpg)\n![Two](/guide/form.jpg)\nb');
    expect(html.match(/<figure>/g).length).toBe(2);
    expect(html.indexOf('</div>')).toBeLessThan(html.indexOf('<p>b</p>'));
    expect(kbDetailToHtml('![One](/guide/home.jpg)')).toMatch(/<\/div>$/);
    expect(kbArticlePrintHtml(KB_ARTICLES.timeoff_employee_guide)).toContain('src="/guide/set-password.jpg"');
  });

  it.each(GUIDES)('%s: in the PDF, all of them, inside the page', async key => {
    serve(true);
    const f = await exportKbArticlePdf(KB_ARTICLES[key]);
    expect(calls.saved).toEqual([f]);
    expect(calls.images.length).toBe(pics(key).length);
    for (const i of calls.images) { expect(i.x + i.w).toBeLessThanOrEqual(562); expect(i.y + i.h).toBeLessThanOrEqual(742); }
    expect(calls.text.join('\n')).not.toContain('](/guide');
  });

  it('a PDF whose pictures did not load fails instead of downloading without them', async () => {
    serve(false);
    await expect(exportKbArticlePdf(KB_ARTICLES.timeoff_employee_guide)).rejects.toThrow(/Could not load/);
    expect(calls.saved).toEqual([]);
  });
});

describe('the heads-up email box', () => {
  it('downloads each guide as a PDF, and says so if it fails', async () => {
    const { HeadsUpEmail } = await import('../views/time-off-invite-tools.js');
    serve(true);
    const c = await mount(h(HeadsUpEmail, { value: 'Hi', onChange: () => {} }));
    const tap = async n => { await act(async () => c.querySelector(`button[aria-label="Download the ${n} guide"]`).click()); };
    const status = () => c.querySelector('[data-guide-downloads] [role=status]')?.textContent || '';
    await tap('employee');
    await vi.waitFor(async () => { await act(async () => {}); expect(status()).toBe('Downloaded Using Time Off.pdf.'); });
    await tap('approver');
    await vi.waitFor(async () => { await act(async () => {}); expect(status()).toBe('Downloaded Approving time off.pdf.'); });
    serve(false);
    await tap('employee');
    await vi.waitFor(async () => { await act(async () => {}); expect(status()).toContain('did not download'); });
  });
});
