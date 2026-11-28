-- When the preview database was last seeded (api/src/previewseed/routes.ts): it is reseeded once a week, not every night.
create table if not exists preview_seed (
  id integer primary key check (id = 1), seeded_for text not null, seeded_at text not null, rows integer not null
);
