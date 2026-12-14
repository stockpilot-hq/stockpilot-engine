-- v4.2.1 (#617): the production-check runner is deleted. Its results table goes with it. DROP TABLE costs no written rows.
drop table if exists check_results;
