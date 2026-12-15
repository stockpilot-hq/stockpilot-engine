-- One stock key (ADR 0014, 0024): owner and record tables that name a stock by symbol gain a nullable isin column, so a symbol
-- rename keeps the star, the notes and the marks attached. Holdings, trades, corporate actions and the Fidelity tables already carry one.
-- Filled from the master list by `python -m stockpilot.platform.owner_isin`; a row it cannot place keeps a null isin and is listed.
alter table watchlist add column isin text;
alter table not_now add column isin text;
alter table mark_seen add column isin text;
alter table action_terms add column isin text;
alter table analyse_calls add column isin text;
alter table news_impact add column isin text;
alter table postmortems add column isin text;
alter table long_term_marks add column isin text;
