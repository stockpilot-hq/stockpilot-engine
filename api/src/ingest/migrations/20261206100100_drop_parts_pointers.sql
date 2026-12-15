-- v4.1 #451: the Parts adapter and the market-calendar read are gone; every public screen is read from the screen store.
-- Both tables held what Jobs published, so a plain DROP; rerunning the Jobs refills the screen store.
drop table if exists parts;
drop table if exists pointers;
