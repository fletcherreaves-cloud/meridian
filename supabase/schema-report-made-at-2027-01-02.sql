-- When a report file was made, read from inside the file (workbook properties). Filled by scripts/report-made-at.mjs; empty until read.
-- The month-end Reports In grid uses it, and falls back to uploaded_at. Adding an empty column changes nothing for any other reader.
alter table public.pending_reports add column if not exists made_at timestamptz;
comment on column public.pending_reports.made_at is 'When the report was made, from the creation time inside the file. Null = not read yet, or the file has none.';
