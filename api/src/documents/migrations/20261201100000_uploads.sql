-- The owner's statements, uploaded from the dashboard: each file is kept as pieces of at most 500 KB (base64 text)
-- until the Documents Job has read it, then the pieces are deleted. `upload_status` is the page's answer.
create table if not exists uploads (
  id text not null, seq integer not null, name text not null, chunk text not null, bytes integer not null,
  person text not null, created_at text not null,
  primary key (id, seq)
);
create table if not exists upload_status (
  id text primary key, state text not null, message text, counts_json text
);
