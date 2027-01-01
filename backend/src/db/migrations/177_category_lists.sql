-- Website lists ClassGuard ships with whose download addresses stopped working
-- (checked 2027-01-01). Each statement looks for the shipped address, so a row
-- someone edited is left alone.
CREATE TEMP TABLE moved_lists (old_url TEXT, new_url TEXT) ON COMMIT DROP;
INSERT INTO moved_lists VALUES
  ('https://cdn.jsdelivr.net/gh/hagezi/dns-blocklists@latest/domains/adult.txt', 'https://raw.githubusercontent.com/hagezi/dns-blocklists/main/wildcard/nsfw-onlydomains.txt'),
  -- The threat list proper: "multi" is mostly advertising and tracking, which
  -- would all have counted as malware.
  ('https://cdn.jsdelivr.net/gh/hagezi/dns-blocklists@latest/domains/multi.txt', 'https://raw.githubusercontent.com/hagezi/dns-blocklists/main/wildcard/tif.medium-onlydomains.txt'),
  ('https://oisd.nl/downloads/dnsmasq2',      'https://raw.githubusercontent.com/sjhgvr/oisd/main/dnsmasq2_big.txt'),
  ('https://nsfw.oisd.nl/downloads/dnsmasq2', 'https://raw.githubusercontent.com/sjhgvr/oisd/main/dnsmasq2_nsfw.txt');

UPDATE category_sources  s SET url = m.new_url FROM moved_lists m WHERE s.url = m.old_url;
UPDATE blocklist_sources s SET url = m.new_url FROM moved_lists m WHERE s.url = m.old_url;
UPDATE category_sources SET name = 'Hagezi Threat Intelligence'
WHERE slug = 'hagezi_threat' AND name = 'Hagezi Multi Threat Intelligence';

-- Turned off, and the websites they already added stay:
--   Shallalist closed.
--   URLhaus needs a personal key since October 2026.
--   OpenPhish's terms allow personal use only, not use by an organization.
UPDATE category_sources SET is_active = false
WHERE url IN ('https://www.shallalist.de/Downloads/shallalist.tar.gz',
              'https://urlhaus.abuse.ch/downloads/text_online/',
              'https://openphish.com/feed.txt');

-- In their place, next to Hagezi's threat list. Its terms allow organizations.
INSERT INTO category_sources (slug, name, url, format, default_category_slug, origin, is_active)
VALUES ('phishing_army', 'Phishing Army', 'https://phishing.army/download/phishing_army_blocklist.txt', 'plain_list', 'phishing', 'Italy (EU)', true)
ON CONFLICT (slug) DO NOTHING;

-- Shown on the Sources tab. The log of a failed download is lost with an update.
ALTER TABLE category_sources
  ADD COLUMN IF NOT EXISTS last_error     TEXT,
  ADD COLUMN IF NOT EXISTS last_failed_at TIMESTAMPTZ;

UPDATE kb_articles SET content_version = '0.46.2', updated_at = NOW(), content = replace(content,
  $kb$They refresh every Sunday morning, and **Sync now** does it right away.$kb$,
  $kb$They refresh every Sunday morning, and **Sync now** does it right away. When a download fails, the list shows why, and ClassGuard tries it again every night.$kb$)
WHERE slug = 'categories' AND md5(content) = '86a6a79670396a44d521bb3fb1a2da8b';
