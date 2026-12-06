-- Marks are per person and per stock (spec #426): `dataset` becomes `person`, `row_key` holds the stock's ISIN (or `*` for "mark all seen"),
-- and `run_id` the published run seen. Kept as a column rename, not a rebuild: mark_seen is owner data (ADR 0011).
alter table mark_seen rename column dataset to person;
alter table mark_seen drop column by_person;
