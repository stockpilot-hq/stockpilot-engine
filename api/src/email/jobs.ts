// The Jobs the morning run (.github/workflows/morning.yml) starts, in the order it names them. The owner's copy of the email
// lists the ones that did not run well; a test keeps this list the same as the workflow's.
export const MORNING_JOBS = [
  "prices_nse",
  "master",
  "indices",
  "announcements",
  "flows",
  "movers",
  "news_feed",
  "news_tag",
  "stock_chart",
  "stock_call",
  "rank",
  "results",
] as const;
