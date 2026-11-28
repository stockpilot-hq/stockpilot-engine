-- Rows the database reported written, per IST day, for the whole Worker (api/src/writes/count.ts).
create table if not exists write_count (
  day text primary key, rows integer not null default 0, updated_at text not null
);
