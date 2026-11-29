# Morning email

The Worker renders both versions; the Apps Script only fetches and sends.

- `GET /api/email/owner` and `/api/email/father` (header `x-health-key`, the shared secret the bridge already holds) answer HTML.
- Owner: call line, market mood, news, coming up, since yesterday, At a glance (needs you, what is running, fresh data sets), build progress, soak, health.
- Father: call line, mood, news, coming up, since yesterday. No technical lines. The call line and "since yesterday" show only when the flag `email_father_call` is on (set it with `POST /api/flags`); until then he gets mood, news and coming up.
- The call line is `money/src/callline`, the same function `/api/today` uses.

## Sending (the one owner step)

`google/bridge.gs` is not in this repo, and an Apps Script time trigger can only be created in the owner's Google account. Add to the bridge script, then add a daily time trigger at 08:45 IST on `sendMorning`:

```js
function sendMorning() {
  const p = PropertiesService.getScriptProperties();
  const base = p.getProperty("WORKER_URL"); // the Worker address
  const key = p.getProperty("HEALTH_SECRET");
  for (const [who, to] of [["owner", p.getProperty("OWNER_EMAIL")], ["father", p.getProperty("FATHER_EMAIL")]]) {
    if (!to) continue;
    const r = UrlFetchApp.fetch(`${base}/api/email/${who}`, { headers: { "x-health-key": key }, muteHttpExceptions: true });
    if (r.getResponseCode() !== 200) continue;
    MailApp.sendEmail({ to, subject: "Morning", htmlBody: r.getContentText() });
  }
}
```

Script properties: `WORKER_URL`, `HEALTH_SECRET`, `OWNER_EMAIL`, `FATHER_EMAIL`. Gmail's free quota is plenty for two a day.
