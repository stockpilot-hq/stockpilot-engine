-- The D1 adapter of the screen store (ADR 0020): the fallback when no KV namespace is bound. Derived data: Jobs rebuild it.
create table if not exists screen_store (
  key text primary key,
  body text not null
);
