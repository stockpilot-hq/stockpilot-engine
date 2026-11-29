-- The `mechanical` dataset's table: one summary row per nightly forecast file (the file itself lives on the public release).
create table if not exists mechanical_runs (
  id text primary key, day text not null, stocks integer not null, coverage real not null
);
