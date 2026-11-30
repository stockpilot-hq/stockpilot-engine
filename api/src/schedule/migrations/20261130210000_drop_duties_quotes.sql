-- v3.2 #297: the quotes duty is gone (Watchlist shows the latest close from Parts), so its tables go. Computed data, dropped not emptied.
drop table if exists quote_cache;
drop table if exists quote_watch;
