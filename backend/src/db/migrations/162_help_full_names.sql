-- The menu now spells out "Network Infrastructure", "DNS Statistics" and
-- "High Availability" (v0.41.1), so the help articles use the same names.
--
-- A title changes only while it's the one ClassGuard shipped, and text only
-- while it's the shipped text (compared by md5), so a school's own edits are
-- kept. content_version stays as it is: these articles were renamed, not
-- reviewed.

UPDATE kb_articles SET title = 'Network Infrastructure' WHERE slug = 'network-infra' AND title = 'Network Infra';
UPDATE kb_articles SET title = 'DNS Statistics'         WHERE slug = 'dns-stats'     AND title = 'DNS Stats';
UPDATE kb_articles SET title = 'High Availability'      WHERE slug = 'ha-cluster'    AND title = 'HA Cluster';

UPDATE kb_articles SET updated_at = NOW(), content =
  replace(replace(content, 'Network Infra', 'Network Infrastructure'), 'HA Cluster', 'High Availability')
WHERE (slug, md5(content)) IN (
  ('dashboard',      'acbe736d6c43163c2791fe3342c95542'),
  ('integrations',   '942ac671019c4cd736f4a1c3120b8e0e'),
  ('lost-mode',      '38b005628f65bad755d597ff34fac8b6'),
  ('system-health',  '7d294ca3bfc36b83c76638f6fb4771c1'),
  ('system-updates', '40fab46429189599da34071ef9679100')
);
