-- Help for the school time zone. As in migration 107, an article changes only
-- while it still has its shipped text, so a school's edits are kept.

UPDATE kb_articles SET content_version = '0.44.0', updated_at = NOW(), content = replace(content,
  $kb$The lists refresh every night at 2:30 by the server's clock.$kb$,
  $kb$The lists refresh every night at 2:30.$kb$)
WHERE slug = 'device-fleet' AND md5(content) = '5e250e5418decbafa352d60f596dee71';

UPDATE kb_articles SET content_version = '0.44.0', updated_at = NOW(), content = replace(content,
  $kb$The times follow the server's clock, which is UTC (Coordinated Universal Time) unless your server is set up differently. If alerts come at odd hours, check that first.$kb$,
  $kb$The times are in the school's time zone, which you choose under **Settings**, on the **Time Zone** tab. If alerts come at odd hours, check that first.$kb$)
WHERE slug = 'filter-bypass' AND md5(content) = '6722a228f351aa18860aed652d1a39ba';

UPDATE kb_articles SET content_version = '0.44.0', updated_at = NOW(), content = replace(content,
  $kb$**Check the time zone.** Lessons start by the server's clock, which is UTC (Coordinated Universal Time) unless your server is set up differently. Try it with one class before you rely on it.$kb$,
  $kb$**Check the time zone.** The top of the page shows which time zone the schedule uses. If none is set, click **Set time zone**, or lessons start hours off.$kb$)
WHERE slug = 'bell-schedule' AND md5(content) = 'e81f2473545183921b49e618a8aee83a';

UPDATE kb_articles SET content_version = '0.44.0', updated_at = NOW(), content = replace(content,
  $kb$refresh every night at 2:30 by the server's clock.$kb$,
  $kb$refresh every night at 2:30.$kb$)
WHERE slug = 'integrations' AND md5(content) = '03aecde8584960129527f54cd29e3125';

UPDATE kb_articles SET content_version = '0.44.0', updated_at = NOW(), content = replace(content,
  $kb$- **DNS & Retention:**
$kb$,
  $kb$- **Time Zone:** the school's time zone. Lessons that start with the bell schedule, Filter Bypass active hours, scheduled backups, nightly updates and the dates in reports follow it. Until you choose one, they follow the server's clock, which is usually UTC (Coordinated Universal Time) and hours off.
- **DNS & Retention:**
$kb$)
WHERE slug = 'settings' AND md5(content) = '8c400afa9de55d970816d9c794d58046';
