-- News items by id (the cards of one stock's news): an indexed lookup, not a walk of the run (brief D8, D11).
create index if not exists dataset_rows_news_item_id on dataset_rows (run_id, json_extract(body, '$.id')) where dataset = 'news_items';
