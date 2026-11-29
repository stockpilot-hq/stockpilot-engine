-- Shared daily data as parts (brief D4, ADR 0010): a few JSON rows per dataset per run, each under 200 KB.
-- Added beside dataset_rows (expand only, D10): Jobs write both for a night, then the old path goes.
create table if not exists parts (
  dataset text not null, run_id text not null, part text not null, body text not null,
  primary key (dataset, run_id, part)
) without rowid;
