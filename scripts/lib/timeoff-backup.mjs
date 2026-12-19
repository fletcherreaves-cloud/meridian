// scripts/lib/timeoff-backup.mjs — pure helpers for the Time Off nightly backup and its restore
// drill (scripts/timeoff-backup-export.mjs, scripts/timeoff-backup-restore-drill.mjs).
// Plan and owner steps: memory/plan-timeoff-nightly-backup-2026-12-19.md.
//
// No network and no environment reads in this file, so every rule that keeps the backup safe is
// unit-tested directly (src/__tests__/timeoff-nightly-backup.test.js):
//   - which tables are exported, and which profiles columns (never ssn, never the PIN columns);
//   - the encryption refuses to run without a real passphrase (there is no unencrypted path);
//   - which stored copies the retention step deletes (only our own file names, never the newest 30);
//   - the restore drill can only ever write into its own scratch schema, never into public.
//
// The encrypted file is plain `openssl enc` format, so a person holding only the passphrase can
// open it without this repo:
//   openssl enc -d -aes-256-cbc -pbkdf2 -iter 600000 -md sha256 -in FILE.tar.enc -out FILE.tar -pass env:TIMEOFF_BACKUP_PASSPHRASE
//   tar -xf FILE.tar        (manifest.json plus one <table>.json.gz per table)

import { createCipheriv, createDecipheriv, createHash, pbkdf2Sync, randomBytes } from 'node:crypto';
import { gzipSync, gunzipSync } from 'node:zlib';

// ── What gets exported ────────────────────────────────────────────────────────────────────────
// The 17 time_off_* tables measured live on 2026-12-19 (pg_tables + pg_constraint), with their
// primary keys, which the export pages in order by. A time_off_* table created later is still
// picked up: the exporter also lists the live tables from PostgREST's schema description and
// adds any new time_off_* one (mergeDiscoveredTables). One of these going MISSING fails the run.
export const TIME_OFF_TABLES = [
  { table: 'time_off_account_status',          order: ['person_id'] },
  { table: 'time_off_admins',                  order: ['person_id'] },
  { table: 'time_off_announcement_reads',      order: ['id'] },
  { table: 'time_off_announcements',           order: ['id'] },
  { table: 'time_off_approval_routing',        order: ['id'] },
  { table: 'time_off_approval_steps',          order: ['id'] },
  { table: 'time_off_audit_log',               order: ['id'] },
  { table: 'time_off_balance_change_requests', order: ['id'] },
  { table: 'time_off_balances',                order: ['person_id', 'bucket', 'year'] },
  { table: 'time_off_benefit_tiers',           order: ['id'] },
  { table: 'time_off_blackout_dates',          order: ['id'] },
  { table: 'time_off_exception_dismissals',    order: ['id'] },
  { table: 'time_off_identity_links',          order: ['id'] },
  { table: 'time_off_policies',                order: ['id'] },
  { table: 'time_off_request_drafts',          order: ['person_id'] },
  { table: 'time_off_requests',                order: ['id'] },
  { table: 'time_off_temp_coverage',           order: ['id'] },
];

// profiles: only what Time Off reads or what a time_off_* row needs to point at. Sources:
// every time_off_* foreign key targets profiles(id); src/lib/supabase.js's
// loadTimeOffEligibleProfiles (id, name, email, role, accessible_locs, person, position_tag,
// merged_into, disabled_at) and loadProfileRosterDates (hire_date, job_title_code,
// job_title_started_at); tenant_id (every write is tenant-scoped); is_test (test accounts are
// kept apart from real ones); created_at (when the account was made, for a faithful restore).
// Deliberately NOT exported: the three Time Off PIN columns (a credential; after a restore each
// person sets a new PIN), phone / phone_source / phone_verified_at, notification_consent(_at),
// force_relogin_at, is_developer, org. There is no ssn column on profiles; the guard below
// refuses one anyway in case a column by that name ever appears.
export const PROFILE_COLUMNS = [
  'id', 'name', 'email', 'role', 'accessible_locs', 'tenant_id', 'person', 'position_tag',
  'hire_date', 'job_title_code', 'job_title_started_at', 'is_test', 'merged_into', 'disabled_at',
  'created_at',
];

// Never exported under any name or table. Mirrors src/lib/profile-columns.js's PROFILE_PIN_COLUMNS.
export const FORBIDDEN_COLUMNS = [
  'ssn', 'timeoff_pin_hash', 'timeoff_pin_fail_count', 'timeoff_pin_locked_until',
];

export const RELATED_TABLES = [
  { table: 'panel_access_overrides', order: ['id'] },
  { table: 'pending_invites',        order: ['email'] },
  { table: 'profiles',               order: ['id'], columns: PROFILE_COLUMNS },
];

/** The full export list: every time_off_* table, then the three related tables. */
export function backupTables() {
  return [...TIME_OFF_TABLES, ...RELATED_TABLES].map(t => ({ ...t, columns: t.columns || null }));
}

/** Throws if a column list names anything on the forbidden list. */
export function assertColumnsAllowed(table, columns) {
  if (!columns) return;
  const bad = columns.filter(c => FORBIDDEN_COLUMNS.includes(String(c).toLowerCase()));
  if (bad.length) throw new Error(`${table}: refusing to export forbidden column(s): ${bad.join(', ')}`);
}

/**
 * Columns for a select=* table, read from PostgREST's schema description. A table with a
 * forbidden column is still exported, but with that column left out (never silently included).
 * Returns null when every column is fine, so the export keeps `select=*`.
 */
export function safeColumnsFor(table, definition) {
  const cols = Object.keys(definition?.properties || {});
  if (!cols.length) return null;
  const keep = cols.filter(c => !FORBIDDEN_COLUMNS.includes(c.toLowerCase()));
  return keep.length === cols.length ? null : keep;
}

/** Primary-key columns from a PostgREST OpenAPI definition (PostgREST marks them `<pk/>`). */
export function primaryKeyFromDefinition(definition) {
  const props = definition?.properties || {};
  return Object.keys(props).filter(k => /<pk\/>/.test(props[k]?.description || ''));
}

/**
 * Merge the fixed list with what is live. Returns { tables, missing, added }.
 * `definitions` is the OpenAPI `definitions` object (table name -> definition).
 */
export function mergeDiscoveredTables(definitions) {
  const live = definitions || {};
  const fixed = backupTables();
  const missing = fixed.filter(t => !live[t.table]).map(t => t.table);
  const known = new Set(fixed.map(t => t.table));
  const added = Object.keys(live)
    .filter(n => /^time_off_[a-z0-9_]+$/.test(n) && !known.has(n))
    .sort()
    .map(n => {
      const pk = primaryKeyFromDefinition(live[n]);
      const cols = Object.keys(live[n]?.properties || {});
      return { table: n, order: pk.length ? pk : cols.slice(0, 1), columns: null };
    });
  const tables = [...fixed, ...added].map(t => {
    const cols = t.columns || safeColumnsFor(t.table, live[t.table]);
    assertColumnsAllowed(t.table, cols);
    return { ...t, columns: cols };
  });
  return { tables, missing, added: added.map(t => t.table) };
}

/** PostgREST query string for one table: explicit columns when restricted, ordered by its key. */
export function selectQuery(t) {
  assertColumnsAllowed(t.table, t.columns);
  const sel = t.columns ? t.columns.join(',') : '*';
  const ord = (t.order || []).map(c => `${c}.asc`).join(',');
  return `select=${sel}` + (ord ? `&order=${ord}` : '');
}

// ── Joining PostgREST pages without re-encoding the rows ─────────────────────────────────────
// The rows are kept as the exact JSON text Postgres produced, never JSON.parse'd and re-written,
// so a numeric 1.50 stays "1.50" and the restore drill's checksum can match live exactly.
/** Join raw JSON-array page bodies into one JSON array text. */
export function joinJsonArrayPages(pages) {
  const inner = pages
    .map(p => String(p).trim())
    .map(p => {
      if (!p.startsWith('[') || !p.endsWith(']')) throw new Error('page is not a JSON array');
      return p.slice(1, -1).trim();
    })
    .filter(Boolean);
  return '[' + inner.join(',') + ']';
}

export const sha256 = buf => createHash('sha256').update(buf).digest('hex');

// ── File names and retention ──────────────────────────────────────────────────────────────────
export const BUCKET = 'timeoff-backups';
export const KEEP_COPIES = 30;
const NAME_RE = /^timeoff-backup-(\d{8}T\d{6}Z)\.tar\.enc$/;

/** timeoff-backup-20261219T084100Z.tar.enc — sorts by time as a plain string. */
export function backupObjectName(date = new Date()) {
  const s = date.toISOString().replace(/[-:]/g, '').replace(/\.\d{3}Z$/, 'Z');
  return `timeoff-backup-${s}.tar.enc`;
}

export const isBackupObjectName = name => NAME_RE.test(String(name || ''));

/** Our own backup names, newest first. Anything else in the bucket is ignored. */
export function sortBackupsNewestFirst(names) {
  return (names || []).filter(isBackupObjectName).sort().reverse();
}

/**
 * Which stored copies to delete: everything of ours past the newest `keep`. Never returns a
 * name that is not one of ours, and returns nothing if `justUploaded` is not in the list (the
 * listing is then not trustworthy, so nothing is deleted on its evidence).
 */
export function selectExpiredBackups(names, keep = KEEP_COPIES, justUploaded = null) {
  if (!Number.isInteger(keep) || keep < 1) throw new Error('keep must be a positive integer');
  const ours = sortBackupsNewestFirst(names);
  if (justUploaded && !ours.includes(justUploaded)) return [];
  return ours.slice(keep).filter(n => n !== justUploaded);
}

// ── Encryption (OpenSSL `enc -aes-256-cbc -pbkdf2 -iter 600000 -md sha256` compatible) ────────
export const PBKDF2_ITER = 600000;
export const MIN_PASSPHRASE_LENGTH = 16;
const MAGIC = Buffer.from('Salted__', 'latin1');

/** Throws unless the passphrase is present and long enough. There is no unencrypted fallback. */
export function requirePassphrase(passphrase) {
  if (typeof passphrase !== 'string' || passphrase.length === 0) {
    throw new Error('TIMEOFF_BACKUP_PASSPHRASE is not set. Refusing to write an unencrypted backup.');
  }
  if (passphrase.length < MIN_PASSPHRASE_LENGTH) {
    throw new Error(`TIMEOFF_BACKUP_PASSPHRASE is shorter than ${MIN_PASSPHRASE_LENGTH} characters. Refusing to run.`);
  }
  return passphrase;
}

function deriveKeyIv(passphrase, salt, iter) {
  const kiv = pbkdf2Sync(Buffer.from(passphrase, 'utf8'), salt, iter, 48, 'sha256');
  return { key: kiv.subarray(0, 32), iv: kiv.subarray(32, 48) };
}

export function encryptBundle(plain, passphrase, { iter = PBKDF2_ITER, salt = randomBytes(8) } = {}) {
  requirePassphrase(passphrase);
  const { key, iv } = deriveKeyIv(passphrase, salt, iter);
  const c = createCipheriv('aes-256-cbc', key, iv);
  return Buffer.concat([MAGIC, salt, c.update(plain), c.final()]);
}

export function decryptBundle(enc, passphrase, { iter = PBKDF2_ITER } = {}) {
  requirePassphrase(passphrase);
  if (enc.length < 32 || !enc.subarray(0, 8).equals(MAGIC)) throw new Error('not an encrypted Time Off backup');
  const salt = enc.subarray(8, 16);
  const { key, iv } = deriveKeyIv(passphrase, salt, iter);
  const d = createDecipheriv('aes-256-cbc', key, iv);
  try {
    return Buffer.concat([d.update(enc.subarray(16)), d.final()]);
  } catch {
    throw new Error('could not decrypt the backup (wrong passphrase or damaged file)');
  }
}

// ── A minimal ustar writer/reader, so a person can open the bundle with plain `tar -xf` ───────
function tarHeader(name, size) {
  const h = Buffer.alloc(512, 0);
  const put = (str, off, len) => h.write(str, off, Math.min(len, Buffer.byteLength(str)), 'latin1');
  const oct = (n, len) => n.toString(8).padStart(len - 1, '0') + '\0';
  if (Buffer.byteLength(name) > 99) throw new Error('tar entry name too long: ' + name);
  put(name, 0, 100);
  put(oct(0o600, 8), 100, 8);
  put(oct(0, 8), 108, 8);
  put(oct(0, 8), 116, 8);
  put(oct(size, 12), 124, 12);
  put(oct(0, 12), 136, 12);
  h.fill(0x20, 148, 156);           // checksum field counts as spaces while summing
  put('0', 156, 1);
  put('ustar\0', 257, 6);
  put('00', 263, 2);
  let sum = 0;
  for (const b of h) sum += b;
  put(sum.toString(8).padStart(6, '0') + '\0 ', 148, 8);
  return h;
}

/** files: [{ name, data: Buffer }] -> tar Buffer */
export function tarPack(files) {
  const parts = [];
  for (const f of files) {
    parts.push(tarHeader(f.name, f.data.length), f.data);
    const pad = (512 - (f.data.length % 512)) % 512;
    if (pad) parts.push(Buffer.alloc(pad, 0));
  }
  parts.push(Buffer.alloc(1024, 0));
  return Buffer.concat(parts);
}

/** tar Buffer -> Map(name -> Buffer). Regular files only. */
export function tarUnpack(buf) {
  const out = new Map();
  let off = 0;
  while (off + 512 <= buf.length) {
    const h = buf.subarray(off, off + 512);
    if (h.every(b => b === 0)) break;
    const name = h.subarray(0, 100).toString('latin1').replace(/\0.*$/s, '');
    const size = parseInt(h.subarray(124, 136).toString('latin1').replace(/\0.*$/s, '').trim() || '0', 8);
    const type = String.fromCharCode(h[156] || 0x30);
    off += 512;
    if (type === '0' || type === '\0') out.set(name, Buffer.from(buf.subarray(off, off + size)));
    off += Math.ceil(size / 512) * 512;
  }
  return out;
}

// ── Bundle = tar of manifest.json + one <table>.json.gz per table, then encrypted ─────────────
export const FORMAT_VERSION = 1;

/** exports: [{ table, columns, order, rows, json }] where json is the raw JSON array text. */
export function buildBundle(exports, createdAt = new Date()) {
  const files = [];
  const manifest = { format: FORMAT_VERSION, created_at: createdAt.toISOString(), tables: [] };
  for (const e of exports) {
    assertColumnsAllowed(e.table, e.columns);
    const raw = Buffer.from(e.json, 'utf8');
    files.push({ name: `${e.table}.json.gz`, data: gzipSync(raw, { level: 9 }) });
    manifest.tables.push({
      table: e.table, columns: e.columns || null, order: e.order || [], rows: e.rows,
      bytes: raw.length, sha256: sha256(raw),
    });
  }
  files.unshift({ name: 'manifest.json', data: Buffer.from(JSON.stringify(manifest, null, 2), 'utf8') });
  return { tar: tarPack(files), manifest };
}

/**
 * tar Buffer -> { manifest, tables: Map(table -> { json, rows }) }, verifying every table's
 * sha256 and row count against the manifest. Throws on any mismatch.
 */
export function openBundle(tar) {
  const files = tarUnpack(tar);
  const m = files.get('manifest.json');
  if (!m) throw new Error('backup has no manifest.json');
  const manifest = JSON.parse(m.toString('utf8'));
  if (manifest.format !== FORMAT_VERSION) throw new Error('unknown backup format ' + manifest.format);
  const tables = new Map();
  for (const t of manifest.tables) {
    const gz = files.get(`${t.table}.json.gz`);
    if (!gz) throw new Error(`backup is missing ${t.table}.json.gz`);
    const raw = gunzipSync(gz);
    if (sha256(raw) !== t.sha256) throw new Error(`${t.table}: checksum does not match the manifest`);
    const json = raw.toString('utf8');
    const rows = JSON.parse(json).length;
    if (rows !== t.rows) throw new Error(`${t.table}: ${rows} rows in the file, manifest says ${t.rows}`);
    tables.set(t.table, { json, rows });
  }
  return { manifest, tables };
}

// ── Restore drill: scratch schema only ────────────────────────────────────────────────────────
export const DRILL_SCHEMA = 'timeoff_restore_drill';
const RESERVED_SCHEMAS = new Set([
  'public', 'auth', 'storage', 'extensions', 'graphql', 'graphql_public', 'realtime', 'vault',
  'pgsodium', 'pgsodium_masks', 'supabase_functions', 'supabase_migrations', 'net', 'cron',
  'pg_catalog', 'information_schema', 'pgbouncer',
]);

/** The only schema the drill may create, fill or drop. Throws for anything else. */
export function assertScratchSchema(schema) {
  const s = String(schema || '');
  if (RESERVED_SCHEMAS.has(s.toLowerCase()) || s.toLowerCase().startsWith('pg_')) {
    throw new Error(`refusing to restore into reserved schema "${s}"`);
  }
  if (!/^timeoff_restore_drill(_[a-z0-9]+)*$/.test(s)) {
    throw new Error(`refusing to restore into "${s}": the drill only writes to a timeoff_restore_drill schema`);
  }
  return s;
}

const IDENT_RE = /^[a-z_][a-z0-9_]*$/;
export function ident(name) {
  if (!IDENT_RE.test(String(name))) throw new Error('unsafe SQL identifier: ' + name);
  return '"' + name + '"';
}

/** A dollar-quote tag that does not occur in the text. */
export function dollarQuote(text, rand = () => randomBytes(6).toString('hex')) {
  for (let i = 0; i < 20; i++) {
    const tag = `$tod${rand()}$`;
    if (!text.includes(tag)) return `${tag}${text}${tag}`;
  }
  throw new Error('could not find a safe dollar-quote tag');
}

/** Split text into pieces of at most `size` characters (pieces are re-joined exactly in SQL). */
export function chunkText(text, size = 200000) {
  const out = [];
  for (let i = 0; i < text.length; i += size) out.push(text.slice(i, i + size));
  return out.length ? out : [''];
}

const colList = cols => cols.map(ident).join(', ');

export function sqlCreateScratchSchema(schema) {
  const s = ident(assertScratchSchema(schema));
  return `drop schema if exists ${s} cascade; create schema ${s}; ` +
    `create table ${s}."_stage" (seq int not null, part text not null);`;
}

export function sqlDropScratchSchema(schema) {
  return `drop schema if exists ${ident(assertScratchSchema(schema))} cascade;`;
}

/** Empty copy of the live table's shape (only the backed-up columns) inside the scratch schema. */
export function sqlCreateScratchTable(schema, table, columns) {
  const s = ident(assertScratchSchema(schema));
  const sel = columns && columns.length ? colList(columns) : '*';
  return `create table ${s}.${ident(table)} as select ${sel} from public.${ident(table)} with no data;`;
}

export function sqlStagePart(schema, seq, part) {
  const s = ident(assertScratchSchema(schema));
  if (!Number.isInteger(seq) || seq < 0) throw new Error('bad seq');
  return `insert into ${s}."_stage" (seq, part) values (${seq}, ${dollarQuote(part)});`;
}

/** Load the staged JSON text into the scratch table, then clear the stage. */
export function sqlLoadFromStage(schema, table) {
  const s = ident(assertScratchSchema(schema));
  const t = `${s}.${ident(table)}`;
  return `insert into ${t} select * from json_populate_recordset(null::${t}, ` +
    `(select string_agg(part, '' order by seq) from ${s}."_stage")::json); truncate ${s}."_stage";`;
}

/** Column names of a scratch table, in order. */
export function sqlScratchColumns(schema, table) {
  const s = assertScratchSchema(schema);
  ident(table);
  return `select column_name from information_schema.columns where table_schema = '${s}' ` +
    `and table_name = '${table}' order by ordinal_position;`;
}

/**
 * Row count + an order-independent checksum over the given columns. Same SQL for the scratch
 * copy and for live, so the two can be compared. Reading `public` here is a plain SELECT.
 */
export function sqlChecksum(schemaOrPublic, table, columns) {
  const s = schemaOrPublic === 'public' ? 'public' : assertScratchSchema(schemaOrPublic);
  if (!columns || !columns.length) throw new Error('checksum needs a column list');
  return `select count(*)::bigint as n, coalesce(md5(string_agg(h, '' order by h)), '') as sum ` +
    `from (select md5(t::text) as h from (select ${colList(columns)} from ${ident(s)}.${ident(table)}) t) x;`;
}

/** Pass/fail per table from the restore drill's measurements. */
export function drillVerdict({ table, backupRows, restoredRows, liveRows, restoredSum, liveSum }) {
  const loaded = restoredRows === backupRows;
  const matchesLive = loaded && liveRows === restoredRows && liveSum === restoredSum;
  return { table, backupRows, restoredRows, liveRows, checksum: restoredSum === liveSum ? 'match' : 'differs', pass: matchesLive };
}
