-- "Never show": the stocks the owner dismissed for good. It was kept in the browser's memory only; now it is an owner row like Not now.
create table if not exists never_show (
  symbol text primary key, isin text, created_at text not null
);
