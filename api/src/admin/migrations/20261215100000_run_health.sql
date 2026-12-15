-- One health row per Job run (kind `job`); source health lands here later as kind `source` (spec #640). Replaces the KV health keys.
create table if not exists run_health (
  kind text not null check (kind in ('job', 'source')),
  name text not null,
  run text not null,
  status text not null,
  rows integer not null default 0,
  at text not null,
  detail text,
  primary key (kind, name, run)
);
create index if not exists run_health_at on run_health (at);
