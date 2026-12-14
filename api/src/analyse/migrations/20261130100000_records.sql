-- Records kept whole as JSON text: archived days, long-term marks and past smallcase orders (ADR 0011). No screen reads them in v3.2.
create table if not exists archived_days (day text primary key, payload text not null);
create table if not exists long_term_marks (symbol text primary key, marked_at text not null, payload text not null);
create table if not exists smallcase_orders (order_key text primary key, placed_at text not null, payload text not null);
