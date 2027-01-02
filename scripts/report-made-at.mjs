#!/usr/bin/env node
// Reads the creation time inside each month-end report file and saves it on the file list (pending_reports.made_at).
// Why: the grid used the time a file reached Meridian, and a file can sit in a folder for hours first (up to 33 hours in December).
// Runs after every qsrsoft-email-parse pass; reads files not read yet, plus files replaced since: the same name downloaded again that day
// overwrites the stored file and adds no new line to the list. --days=N looks further back (default 7).
import * as XLSX from 'xlsx';
import { pathToFileURL } from 'node:url';
import { CHECKLIST_TYPES } from '../src/engine/report-checklist.js';

// The workbook's own creation time as an ISO string, or null when the file has none.
export function madeAtFrom(buf) {
  try {
    const d = XLSX.read(buf, { type: 'buffer', bookProps: true }).Props?.CreatedDate;
    const ms = d ? +new Date(d) : NaN;
    return Number.isFinite(ms) ? new Date(ms).toISOString() : null;
  } catch { return null; }
}

// A file stored again after its line was added, whose saved time is older than that second save.
export const wasReplaced = (f, storedAt) => storedAt > Date.parse(f.uploaded_at) + 2 * 6e4 && storedAt > Date.parse(f.made_at) + 5 * 6e4;

async function main() {
  const { safeCreateClient } = await import('./lib/safe-supabase-client.mjs');
  const days = Number((process.argv.find(a => a.startsWith('--days=')) || '').slice(7)) || 7;
  const sb = safeCreateClient(process.env.VITE_SUPABASE_URL, process.env.SUPABASE_SERVICE_ROLE_KEY);
  const rows = [];
  for (let from = 0; ; from += 1000) {
    const { data, error } = await sb.from('pending_reports').select('id,storage_path,source,uploaded_at,made_at').in('report_type', CHECKLIST_TYPES)
      .gte('uploaded_at', new Date(Date.now() - days * 864e5).toISOString()).order('id').range(from, from + 999);
    if (error) throw new Error(`file list: ${error.message}`);
    rows.push(...data);
    if (data.length < 1000) break;
  }
  const list = rows.filter(f => !f.made_at);
  // Files sit in one folder per day; list only the folders that hold files already read.
  const read = rows.filter(f => f.made_at && f.source !== 'manual'), dir = f => f.storage_path.split('/').slice(0, -1).join('/');
  for (const folder of new Set(read.map(dir))) {
    const stored = new Map();
    for (let offset = 0; ; offset += 1000) {
      const { data, error } = await sb.storage.from('qsr-reports').list(folder, { limit: 1000, offset });
      if (error) throw new Error(`folder ${folder}: ${error.message}`);
      for (const o of data) stored.set(`${folder}/${o.name}`, Date.parse(o.updated_at));
      if (data.length < 1000) break;
    }
    list.push(...read.filter(f => dir(f) === folder && wasReplaced(f, stored.get(f.storage_path))));
  }
  let saved = 0, none = 0, failed = 0, i = 0;
  const worker = async () => {
    while (i < list.length) {
      const f = list[i++];
      const { data: blob, error } = await sb.storage.from(f.source === 'manual' ? 'reports' : 'qsr-reports').download(f.storage_path);
      if (error || !blob) { failed++; continue; }
      const made_at = madeAtFrom(Buffer.from(await blob.arrayBuffer()));
      if (!made_at) { none++; continue; }
      const { error: e2 } = await sb.from('pending_reports').update({ made_at }).eq('id', f.id);
      if (e2) failed++; else saved++;
    }
  };
  await Promise.all(Array.from({ length: 6 }, worker));
  console.log(`[report-made-at] ${list.length} file(s) to read: ${saved} saved, ${none} with no time inside, ${failed} failed`);
  if (failed && !saved) process.exitCode = 1;
}
if (import.meta.url === pathToFileURL(process.argv[1] || '').href) main().catch(e => { console.error(`[report-made-at] ${e.message}`); process.exitCode = 1; });
