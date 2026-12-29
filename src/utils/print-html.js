// @ts-nocheck
// Shared "print/export a standalone HTML document" helper.
//
// Every print/export flow in the app used to build an HTML string and call
// window.open('', '_blank') + document.write to show it, then (usually)
// setTimeout(() => w.print(), ...). On iOS -- especially inside the
// home-screen PWA, which has no browser chrome at all -- window.open('', ...)
// does not reliably open a real second tab: sometimes it silently no-ops,
// sometimes it navigates the CURRENT webview to the blank document instead
// of opening a new one. Either way there is no back button, so the only way
// out is to force-quit and relaunch the app (reported 2026-09-03).
//
// Fix: never call window.open at all. Render the report inside a same-page
// full-screen overlay (an iframe hosted in THIS document), so the app never
// navigates anywhere -- there is always a real, in-page "Close" button to
// get back, on every platform. print() is invoked on the iframe's own
// window, which triggers the native print/PDF sheet exactly like before;
// dismissing that sheet returns to the overlay, not to a dead tab.
//
// Optional `opts.share` (Sous Chef rollout, 2026-12-10) -- pass `{ title }` to add a "📤 Share"
// button into the bar alongside Print/Close. Opt-in, not a default: this helper has 63 call
// sites across 37 files and the ask for this rollout was a named, bounded first slice (Food
// Cost/FOB, Performance Reviews, Smart/Monthly Targets, Visit Readiness), not every printHtml()
// caller at once -- so the other ~32 files are unaffected unless/until a later pass opts them in
// too. Reuses the exact same primitives RoutePanelShell's own "📸 Share" button already uses
// (capturePanelScreenshot + shareFileOrSave from src/utils/share.js) rather than inventing a
// second share mechanism: it screenshots the iframe's rendered document body (the actual printed
// report -- same fidelity reasoning as capturePanelScreenshot's own header comment) and hands
// that image to the OS share sheet, falling back to copy-image-to-clipboard, then a plain PNG
// download, exactly like the screenshot button does.
export function printHtml(html, opts = {}) {
  const autoPrint = opts.autoPrint !== false;
  const shareOpt = opts.share || null;
  const overlay = document.createElement('div');
  overlay.style.cssText = 'position:fixed;inset:0;z-index:99999;background:#fff;display:flex;flex-direction:column';
  const bar = document.createElement('div');
  bar.style.cssText = 'flex:0 0 auto;display:flex;align-items:center;justify-content:flex-end;gap:8px;padding:8px 12px;background:#1c1c1e';
  const iframe = document.createElement('iframe');
  iframe.style.cssText = 'flex:1 1 auto;border:0;width:100%;background:#fff';

  const doPrint = () => { try { iframe.contentWindow.focus(); iframe.contentWindow.print(); } catch { /* ignore */ } };
  const close = () => { document.removeEventListener('keydown', onKey); if (overlay.parentNode) overlay.parentNode.removeChild(overlay); };
  const onKey = e => { if (e.key === 'Escape') close(); };
  document.addEventListener('keydown', onKey);

  const mkBtn = (label, onClick, bg) => {
    const b = document.createElement('button');
    b.type = 'button';
    b.textContent = label;
    b.onclick = onClick;
    b.style.cssText = `font:600 13px -apple-system,Segoe UI,Roboto,sans-serif;padding:7px 16px;border-radius:6px;border:none;cursor:pointer;color:#fff;background:${bg}`;
    return b;
  };
  let shareBtn = null;
  if (shareOpt) {
    const shareTitle = shareOpt.title || 'Meridian';
    let shareBusy = false;
    const doShare = async () => {
      if (shareBusy) return;
      shareBusy = true;
      const prevLabel = shareBtn.textContent;
      shareBtn.textContent = '⏳';
      try {
        // Lazy imports -- the overwhelming majority of printHtml() callers never pass `share`,
        // so the html2canvas chunk (and even this small module graph) should only load for the
        // panels that opted in, not for every print/export flow in the app.
        const [{ capturePanelScreenshot }, { shareFileOrSave }] = await Promise.all([
          import('./panel-screenshot.js'), import('./share.js'),
        ]);
        const blob = await capturePanelScreenshot(iframe.contentWindow?.document?.body);
        if (!blob) { shareBtn.textContent = '✗ Share failed'; setTimeout(() => { shareBtn.textContent = prevLabel; }, 2500); return; }
        const slug = String(shareTitle).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '') || 'report';
        const filename = `meridian-${slug}-${new Date().toISOString().slice(0, 10)}.png`;
        const file = new File([blob], filename, { type: 'image/png' });
        const result = await shareFileOrSave({ file, title: shareTitle, filename });
        shareBtn.textContent = result.cancelled ? prevLabel
          : result.ok ? (result.method === 'share' ? '✓ Shared' : result.method === 'clipboard' ? '✓ Copied image' : '✓ Saved PNG')
          : '✗ Share failed';
      } catch {
        shareBtn.textContent = '✗ Share failed';
      }
      setTimeout(() => { if (shareBtn) shareBtn.textContent = prevLabel; }, 2500);
      shareBusy = false;
    };
    shareBtn = mkBtn('📤 Share', doShare, '#374151');
    shareBtn.title = 'Share this report via your device’s share sheet, or copy/save it as an image';
  }
  if (shareBtn) bar.appendChild(shareBtn);
  bar.appendChild(mkBtn('🖨 Print', doPrint, '#0f172a'));
  bar.appendChild(mkBtn('✕ Close', close, '#4b5563'));
  overlay.appendChild(bar);
  overlay.appendChild(iframe);
  document.body.appendChild(overlay);

  const doc = iframe.contentWindow.document;
  doc.open();
  doc.write(html);
  doc.close();

  // Pictures (the Time Off guides have them) must arrive before the print sheet opens, or they print blank. Capped at 5s.
  const waiting = [...(doc.images || [])].filter(i => !i.complete)
    .map(i => new Promise(done => { i.onload = done; i.onerror = done; }));
  if (autoPrint && !waiting.length) setTimeout(doPrint, 300);
  else if (autoPrint) Promise.race([Promise.all(waiting), new Promise(done => setTimeout(done, 5000))]).then(() => setTimeout(doPrint, 300));

  return { close, print: doPrint };
}
