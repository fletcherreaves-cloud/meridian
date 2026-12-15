// @ts-nocheck
// "Third check" card 3 (2026-12-15) -- the real consumer, end to end. Background cloud syncs
// (the pending_reports email auto-ingest) feed the SAME handleFiles() pipeline as a hand-dropped
// file; the "Upload summary" modal must open only for the latter.
//
// Supabase is fully mocked at the network layer (page.route) -- no real credentials, no secret
// key, every write answered with an empty 200. The app talks to whatever VITE_SUPABASE_URL the dev
// server was started with, so this skips itself when none is configured (a bare CI checkout).
// Not wired into CI, like the rest of e2e/ (see e2e/README.md).
import { test, expect } from '@playwright/test';
import * as XLSX from 'xlsx';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const SB = (process.env.VITE_SUPABASE_URL || '').replace(/\/$/, '');

function onHandWorkbook() {
  const wb = XLSX.utils.book_new();
  const rows = [
    ['Store 3708 — On Hand Inventory 2026-12'],
    ['WRIN', 'Description', 'Class', 'Case', 'Pack', 'Loose', 'Total Units', 'Unit Price', 'On Hand Amt'],
    ['1234567', 'Fries', 'Food', 1, 0, 0, 10, 2.5, 25],
  ];
  XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(rows), 'Sheet1');
  return XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' });
}

test.describe('Upload summary only follows a user-started upload', () => {
  test.skip(!SB, 'VITE_SUPABASE_URL not set -- the app has no Supabase client to sync from');

  test('background email sync: no modal; hand-picked file: modal', async ({ page }) => {
    test.setTimeout(90_000);
    const bytes = onHandWorkbook();
    const pending = [1, 2, 3, 4].map(i => ({
      id: 9000 + i, filename: `On Hand Inventory 000370${i}.xlsx`, storage_path: `onhand/oh${i}.xlsx`,
      report_type: 'onhand', source: 'email', processed: false,
    }));
    const cors = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': '*', 'access-control-expose-headers': '*' };
    await page.route(SB + '/**', async route => {
      const req = route.request(); const u = new URL(req.url()); const m = req.method();
      if (m === 'OPTIONS') return route.fulfill({ status: 204, headers: cors });
      if (m !== 'GET' && m !== 'HEAD') return route.fulfill({ status: 200, headers: cors, contentType: 'application/json', body: '[]' });
      if (u.pathname.startsWith('/storage/v1/object/')) return route.fulfill({ status: 200, headers: { ...cors, 'content-type': 'application/octet-stream' }, body: bytes });
      if (u.pathname === '/rest/v1/pending_reports' && u.search.includes('source=neq.manual')) {
        return route.fulfill({ status: 200, headers: cors, contentType: 'application/json', body: JSON.stringify(pending) });
      }
      return route.fulfill({ status: 200, headers: { ...cors, 'content-range': '*/0' }, contentType: 'application/json', body: '[]' });
    });

    await page.goto('/', { waitUntil: 'domcontentloaded' });
    // The sync is real: wait until this device has recorded all 4 email reports as ingested.
    await expect.poll(() => page.evaluate(() => localStorage.getItem('mf_email_report_ids')), { timeout: 60_000 })
      .toBe(JSON.stringify(['9001', '9002', '9003', '9004']));
    await page.waitForTimeout(1000);
    await expect(page.getByText('Upload summary')).toHaveCount(0);

    // A person picks a file through the real input -> the summary must appear.
    const file = path.join(os.tmpdir(), 'On Hand Inventory 0003708.xlsx');
    fs.writeFileSync(file, bytes);
    await page.locator('#file-input-main').setInputFiles(file);
    await expect(page.getByText('Upload summary')).toBeVisible({ timeout: 20_000 });
    await expect(page.getByText('Received 1 file · parsed 1')).toBeVisible();
  });
});
