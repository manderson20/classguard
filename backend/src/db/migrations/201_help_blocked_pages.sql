-- Pages that Chrome blocks are now recorded (v0.57.2). Only replaces shipped text.
UPDATE kb_articles SET content_version = '0.57.2', updated_at = NOW(), content = replace(content,
  'Every page students opened in Chrome with the ClassGuard extension, at school and at home, whether it was allowed or blocked.',
  'Every page students opened, or tried to open, in Chrome with the ClassGuard extension, at school and at home. Blocked pages are marked. Before version 0.57.2, pages that Chrome itself blocked weren''t recorded.')
WHERE slug = 'browser-history' AND strpos(content, 'at school and at home, whether it was allowed or blocked.') > 0;

UPDATE kb_articles SET content_version = '0.57.2', updated_at = NOW(), content = replace(content,
  '- **DNS Filtering Report:** lookups, how much was blocked and why.',
  '- **DNS Filtering Report:** lookups, how much was blocked and why, and which pages were blocked in students'' Chrome.')
WHERE slug = 'reports' AND strpos(content, '- **DNS Filtering Report:** lookups, how much was blocked and why.') > 0;
