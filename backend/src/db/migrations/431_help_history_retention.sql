-- Help for how long browsing history is kept. Each part is replaced only where it
-- still stands as shipped, so what a school edited itself stays.
UPDATE kb_articles SET content_version = '0.98.0', updated_at = NOW(), content = replace(replace(content,
  $kb$  - **Data Retention:** how long lookups and browsing history are kept. It's 90 days unless someone changes it on the server, and the page shows how.
$kb$, ''),
  $kb$- **Screen Time & Retention:**
$kb$,
  $kb$- **Screen Time & Retention:**
  - **Browsing History:** how long the pages opened in Chrome and the website lookups are kept, from 90 days to forever. It's 90 days unless you change it. See **Choose how long browsing history is kept** below.
$kb$)
WHERE slug = 'settings' AND strpos(content, '  - **Browsing History:**') = 0;

UPDATE kb_articles SET content_version = '0.98.0', updated_at = NOW(), content = replace(content,
  $kb$**Change how long DNS logs are kept**

Run this on the primary server, with the number of days you want:

```
docker exec classguard-postgres psql -U classguard -d classguard \
  -c "SELECT remove_retention_policy('dns_logs')" \
  -c "SELECT add_retention_policy('dns_logs', INTERVAL '90 days')"
```

For browsing history, use `browser_history` instead of `dns_logs`. With fewer days, the older entries are deleted for good.$kb$,
  $kb$**Choose how long browsing history is kept**

1. Open **Settings** and choose **Screen Time & Retention**.
2. Under **Browsing History**, choose a time. The page shows about how much disk space it takes, and how much room each server has left.
3. Click **Save**.

- It covers **Browser History**, **DNS Logs**, and the reports and exports made from them. Older history is deleted each night and can't be brought back.
- A longer time doesn't bring back what was already deleted. History grows from the day you change it.
- The monthly filtering reports for E-Rate are kept for 10 years, whatever you choose.
- Screen time, screenshots and AI chats have their own times.
- **Disk space:** in a test with 500 students, each with 1,500 lookups and 150 pages on a school day, a year took about 5 GB. Each restore point holds a copy of the history too, and the last three automatic ones are kept, so plan for about four times that. Every server needs this room.
- Laws and your district's records policy may say how long to keep student records. Keep no more than you need, because a records request can ask for everything you have.$kb$)
WHERE slug = 'settings';

UPDATE kb_articles SET content_version = '0.98.0', updated_at = NOW(), content = replace(content,
  $kb$Lookups are kept for 90 days, unless your server is set up differently. See **Settings**.$kb$,
  $kb$Lookups are kept for 90 days, unless your school chose another time under **Settings**, on the **Screen Time & Retention** page.$kb$)
WHERE slug = 'dns-logs';

UPDATE kb_articles SET content_version = '0.98.0', updated_at = NOW(), content = replace(content,
  $kb$- History is kept for 90 days, unless your server is set up differently. See **Settings**.$kb$,
  $kb$- History is kept for 90 days, unless your school chose another time under **Settings**, on the **Screen Time & Retention** page.$kb$)
WHERE slug = 'browser-history';
