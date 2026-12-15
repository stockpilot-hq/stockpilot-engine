-- v4 #395: tables only deleted routes read. Each holds public data a Job computes (or nothing at all), none is an owner
-- or record table (api/migrate/data-rule.test.ts). A plain DROP; rerunning the Job refills what is still wanted.
drop table if exists stock_series;
drop table if exists dividends;
drop table if exists prototypes_waiting;
drop table if exists dataset_files;
