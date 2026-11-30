-- Bench reports: one row per scored run, newest wins.
create table if not exists bench_reports (
  at text primary key, fingerprint text not null, model text not null, red text not null, body text not null
);
