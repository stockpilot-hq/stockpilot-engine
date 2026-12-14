-- Four tables no route, Job or seed reads or writes: trade tags, nightly notes, smallcase orders and archived days.
-- Nothing in the code has ever inserted a row into them (the only statements naming them are their own create), so none
-- holds owner data or a record of what was said.
-- Kept on purpose: auth_links and whatsnew_seen, because the sign-in and what's-new routes still read and write them;
-- fund_call_days, because the old store's drop copied nights of fund calls into it, so it holds records of what was said.
drop table if exists trade_tags;
drop table if exists nightly_notes;
drop table if exists smallcase_orders;
drop table if exists archived_days;
