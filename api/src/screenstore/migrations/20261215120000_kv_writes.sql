-- The write door's count (ADR 0029): KV writes that landed, per quota day (00:00 UTC) and key kind. Counting here spends no KV write.
create table if not exists kv_writes (
  day text not null,
  kind text not null,
  n integer not null default 0,
  primary key (day, kind)
);
