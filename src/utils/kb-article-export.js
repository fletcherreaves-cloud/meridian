// @ts-nocheck
// Print and Export for Knowledge Base articles (owner, 2026-12-20: "for all help articles, allow for print and
// export"). Used by the article card every InfoIcon opens and by the Knowledge Base panel's article view, so it
// covers every article, not only the Time Off guides.
//
// Print: the article alone (category, title, summary, body) as a light, standalone HTML page, shown through the
// shared printHtml() overlay (an iframe in this page, never window.open: see print-html.js for why window.open
// strands iOS home-screen users). print() runs on that iframe's own window, so the app shell never prints.
//
// Export: a real, downloaded PDF named "<article title>.pdf", written as text (selectable, paginated) with the
// jsPDF the Reports exports already use, loaded lazily through lib/jspdf-lazy.js so nothing joins the startup
// bundle. Not html2canvas (exportReportPDFFromHTML): that fits each section onto one page image, which shrinks a
// long guide to unreadable type.
//
// The body markup follows knowledge-base.js's mdToNodes rules (#/##/### headings, "-" bullets, "1." steps, "---"
// rules, a line that is only **bold**, **bold** inline), so the printout reads like the card.
import { printHtml } from './print-html.js';
import { loadJsPDF } from '../lib/jspdf-lazy.js';

function esc(v) {
  return String(v ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}
const inlineHtml = (s) => esc(s).replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>');

/** "Running Time Off (admin guide)" -> "Running Time Off (admin guide).pdf"; strips characters no file system allows. */
export function kbArticleFilename(title, ext = 'pdf') {
  const base = String(title || '').replace(/[\\/:*?"<>|\u0000-\u001f]+/g, '-').replace(/\s+/g, ' ').trim() || 'Article';
  return `${base}.${ext}`;
}

// A picture in a guide is a line of its own: ![Caption](/guide/name.jpg). Only our own /guide/ files count, so article text
// can never pull in anything from elsewhere. Pictures on consecutive lines sit side by side.
const PICTURE_RE = /^!\[([^\]]*)\]\((\/guide\/[a-z0-9-]+\.jpg)\)$/;
export function parseGuidePicture(line) {
  const m = PICTURE_RE.exec(String(line || '').trim());
  return m ? { caption: m[1], src: m[2] } : null;
}

/** Body markdown -> HTML string, same line rules as the card's mdToNodes. */
export function kbDetailToHtml(text) {
  if (!text) return '';
  const out = [];
  let items = [], tag = 'ul';
  const flush = () => { if (items.length) { out.push(`<${tag}>${items.map(li => `<li>${inlineHtml(li)}</li>`).join('')}</${tag}>`); items = []; } };
  let inPics = false;
  for (const line of String(text).split('\n')) {
    const t = line.trim();
    const pic = parseGuidePicture(t);
    if (pic) {
      flush();
      if (!inPics) { out.push('<div class="pics">'); inPics = true; }
      out.push(`<figure><img src="${esc(pic.src)}" alt="${esc(pic.caption)}"><figcaption>${esc(pic.caption)}</figcaption></figure>`);
      continue;
    }
    if (inPics) { out.push('</div>'); inPics = false; }
    if (!t) { flush(); continue; }
    if (/^#\s/.test(t)) { flush(); out.push(`<h2>${inlineHtml(t.replace(/^#+\s*/, ''))}</h2>`); continue; }
    if (/^##\s/.test(t)) { flush(); out.push(`<h3>${inlineHtml(t.replace(/^#+\s*/, ''))}</h3>`); continue; }
    if (/^###\s/.test(t)) { flush(); out.push(`<h4>${inlineHtml(t.replace(/^#+\s*/, ''))}</h4>`); continue; }
    if (/^[-*]\s/.test(t)) { if (tag !== 'ul') flush(); tag = 'ul'; items.push(t.replace(/^[-*]\s/, '')); continue; }
    if (/^\d+\.\s/.test(t)) { if (tag !== 'ol') flush(); tag = 'ol'; items.push(t.replace(/^\d+\.\s/, '')); continue; }
    if (/^---+$/.test(t)) { flush(); out.push('<hr>'); continue; }
    if (/^\*\*.*\*\*:?$/.test(t)) { flush(); out.push(`<p class="lead">${esc(t.replace(/\*\*/g, ''))}</p>`); continue; }
    flush();
    out.push(`<p>${inlineHtml(t)}</p>`);
  }
  if (inPics) out.push('</div>');
  flush();
  return out.join('\n');
}

// Time Off guides go to people who only know the app as Time Off (owner, 2026-12-29), so they set their own footer.
const footerOf = (a) => a.footer || 'Meridian Knowledge Base';

/** The standalone, light-background print document for one article. */
export function kbArticlePrintHtml(article) {
  const a = article || {};
  return `<!DOCTYPE html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>${esc(a.title)}</title><style>
  html,body{background:#fff;color:#111}
  body{font-family:-apple-system,Segoe UI,Roboto,Arial,sans-serif;font-size:13px;line-height:1.55;margin:28px auto;max-width:760px;padding:0 16px}
  .cat{font-size:10px;font-weight:700;letter-spacing:.5px;text-transform:uppercase;color:#8a6a00;margin:0 0 4px}
  h1{font-size:22px;margin:0 0 10px;line-height:1.25}
  .sum{background:#f6f6f6;border-left:3px solid #f5bc00;padding:8px 12px;margin:0 0 16px;color:#333}
  h2{font-size:17px;margin:18px 0 6px;border-bottom:1px solid #ddd;padding-bottom:4px}
  h3{font-size:15px;margin:16px 0 4px}
  h4{font-size:12px;margin:14px 0 4px;letter-spacing:.3px;text-transform:uppercase;color:#8a6a00}
  p{margin:0 0 6px} p.lead{font-weight:700;margin-top:10px}
  ul,ol{margin:4px 0 8px;padding-left:22px} li{margin-bottom:3px}
  hr{border:0;border-top:1px solid #ddd;margin:10px 0}
  .pics{display:flex;flex-wrap:wrap;gap:16px;margin:10px 0 14px} figure{margin:0;width:230px;page-break-inside:avoid;break-inside:avoid}
  figure img{display:block;width:100%;height:auto;border:1px solid #ccc;border-radius:8px} figcaption{font-size:11px;color:#555;margin-top:4px}
  .foot{margin-top:24px;font-size:10px;color:#777}
  h2,h3,h4{page-break-after:avoid} li,p{page-break-inside:avoid}
  @media print{body{margin:0 auto}}
</style></head><body>
  ${a.category ? `<div class="cat">${esc(a.category)}</div>` : ''}
  <h1>${esc(a.title)}</h1>
  ${a.summary ? `<div class="sum">${inlineHtml(a.summary)}</div>` : ''}
  ${kbDetailToHtml(a.detail)}
  <div class="foot">${esc(footerOf(a))}</div>
</body></html>`;
}

/** Opens the print view (the article only) and starts printing. Returns printHtml's {close, print}. */
export function printKbArticle(article, opts = {}) {
  return printHtml(kbArticlePrintHtml(article), opts);
}

// jsPDF's built-in Helvetica only covers Latin-1, so typographic characters the guides use are mapped to plain
// ones and anything else outside Latin-1 (emoji, arrows) is dropped, rather than printing as garbage.
export function pdfSafeText(s) {
  return String(s ?? '')
    .replace(/[\u2013\u2014\u2212]/g, '-')
    .replace(/[\u2018\u2019\u201a\u2032]/g, "'")
    .replace(/[\u201c\u201d\u201e\u2033]/g, '"')
    .replace(/\u2026/g, '...')
    .replace(/[\u2192\u21d2]/g, '->')
    .replace(/[\u2190\u21d0]/g, '<-')
    .replace(/[\u2022\u25cf]/g, '-')
    .replace(/\u00a0/g, ' ')
    .replace(/[^\u0000-\u00ff]/g, '')
    .replace(/[ \t]{2,}/g, ' ');
}
const stripBold = (s) => String(s).replace(/\*\*([^*]+)\*\*/g, '$1').replace(/\*\*/g, '');

async function loadPicture(src) {
  const r = await fetch(src);
  if (!r.ok || !/^image\//.test(r.headers.get('content-type') || '')) throw new Error(`Could not load ${src}`);
  return new Uint8Array(await r.arrayBuffer());
}

/** Downloads the article as a text PDF, "<article title>.pdf". Resolves to the filename. */
export async function exportKbArticlePdf(article) {
  const a = article || {};
  const { jsPDF } = await loadJsPDF();
  // A guide missing its pictures should fail and say so, not quietly download without them.
  const srcs = [...new Set(String(a.detail || '').split('\n').map(parseGuidePicture).filter(Boolean).map(p => p.src))];
  const pictures = Object.fromEntries(await Promise.all(srcs.map(async s => [s, await loadPicture(s)])));
  const doc = new jsPDF({ orientation: 'portrait', unit: 'pt', format: 'letter' });
  const W = doc.internal.pageSize.getWidth(), H = doc.internal.pageSize.getHeight();
  const M = 50, maxW = W - M * 2;
  let y = M;
  const newPageIfNeeded = (need) => { if (y + need > H - M) { doc.addPage(); y = M; } };
  const write = (text, { size = 10, style = 'normal', color = [17, 17, 17], indent = 0, after = 4, marker = null } = {}) => {
    const clean = pdfSafeText(stripBold(text)).trim();
    if (!clean) return;
    doc.setFont('helvetica', style);
    doc.setFontSize(size);
    doc.setTextColor(color[0], color[1], color[2]);
    const lineH = size * 1.4;
    const lines = doc.splitTextToSize(clean, maxW - indent);
    lines.forEach((ln, i) => {
      newPageIfNeeded(lineH);
      y += size;
      if (i === 0 && marker === 'dot') doc.circle(M + indent - 8, y - size * 0.33, 1.6, 'F');
      else if (i === 0 && marker) doc.text(marker, M + indent - 16, y);
      doc.text(ln, M + indent, y);
      y += lineH - size;
    });
    y += after;
  };
  const rule = () => { newPageIfNeeded(12); y += 4; doc.setDrawColor(210, 210, 210); doc.line(M, y, W - M, y); y += 8; };

  if (a.category) write(String(a.category).toUpperCase(), { size: 8, style: 'bold', color: [138, 106, 0], after: 2 });
  write(a.title, { size: 18, style: 'bold', after: 6 });
  if (a.summary) write(a.summary, { size: 10, style: 'italic', color: [70, 70, 70], after: 10 });

  const PIC_W = 165, PIC_GAP = 24;
  const drawPictures = (row) => {
    const items = row.map(p => {
      const d = doc.getImageProperties(pictures[p.src]);
      return { ...p, h: PIC_W * d.height / d.width };
    });
    const rowH = Math.max(...items.map(p => p.h));
    newPageIfNeeded(rowH + 26);
    y += 4;
    items.forEach((p, i) => {
      const x = M + i * (PIC_W + PIC_GAP);
      doc.addImage(pictures[p.src], 'JPEG', x, y, PIC_W, p.h);
      doc.setDrawColor(200, 200, 200);
      doc.rect(x, y, PIC_W, p.h);
      doc.setFont('helvetica', 'normal'); doc.setFontSize(8); doc.setTextColor(90, 90, 90);
      doc.text(pdfSafeText(p.caption), x, y + p.h + 11, { maxWidth: PIC_W });
    });
    y += rowH + 24;
  };

  // A heading never sits alone at the bottom of a page.
  const keepWithNext = () => newPageIfNeeded(64);

  let n = 0, row = [];
  for (const line of String(a.detail || '').split('\n')) {
    const t = line.trim();
    const pic = parseGuidePicture(t);
    if (pic) { row.push(pic); if (row.length === 2) { drawPictures(row); row = []; } continue; }
    if (row.length) { drawPictures(row); row = []; }
    if (!/^\d+\.\s/.test(t)) n = 0;
    if (!t) { y += 4; continue; }
    if (/^#\s/.test(t)) { keepWithNext(); write(t.replace(/^#+\s*/, ''), { size: 15, style: 'bold', after: 2 }); rule(); continue; }
    if (/^##\s/.test(t)) { keepWithNext(); y += 4; write(t.replace(/^#+\s*/, ''), { size: 13, style: 'bold', after: 3 }); continue; }
    if (/^###\s/.test(t)) { keepWithNext(); y += 4; write(t.replace(/^#+\s*/, '').toUpperCase(), { size: 10, style: 'bold', color: [138, 106, 0], after: 3 }); continue; }
    if (/^[-*]\s/.test(t)) { write(t.replace(/^[-*]\s/, ''), { indent: 16, marker: 'dot', after: 2 }); continue; }
    if (/^\d+\.\s/.test(t)) { n += 1; write(t.replace(/^\d+\.\s/, ''), { indent: 18, marker: `${n}.`, after: 2 }); continue; }
    if (/^---+$/.test(t)) { rule(); continue; }
    if (/^\*\*.*\*\*:?$/.test(t)) { keepWithNext(); write(t, { style: 'bold', after: 2 }); continue; }
    write(t);
  }

  if (row.length) drawPictures(row);

  const pages = doc.getNumberOfPages();
  for (let i = 1; i <= pages; i++) {
    doc.setPage(i);
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(8);
    doc.setTextColor(120, 120, 120);
    doc.text(pdfSafeText(`${a.title || ''} - ${footerOf(a)}`), M, H - 24);
    doc.text(`Page ${i} of ${pages}`, W - M, H - 24, { align: 'right' });
  }
  const filename = kbArticleFilename(a.title);
  doc.save(filename);
  return filename;
}
