-- v3.3 #329: the search box reads the `search` payload (master rows), not a stock-list file stored in the database.
drop table if exists stocklist_files;
