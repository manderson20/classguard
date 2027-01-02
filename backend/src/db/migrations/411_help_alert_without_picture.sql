-- Only replaces shipped text.
UPDATE kb_articles SET content_version = '0.96.0', updated_at = NOW(), content = replace(content,
  'ClassHawk covers larger pictures it hasn''t checked yet',
  '**An alert without a screenshot** means that Chrome couldn''t take or send one: the page was behind another tab, the student closed it, or the connection or a disk was full. The alert, its email and its banner still go out.

ClassHawk covers larger pictures it hasn''t checked yet')
WHERE slug = 'screenshots' AND strpos(content, '**An alert without a screenshot**') = 0;

UPDATE kb_articles SET content_version = '0.96.0', updated_at = NOW(), content = replace(content,
  'A match takes a screenshot, which goes to **Screenshots** for review.',
  'A match takes a screenshot, which goes to **Screenshots** for review. If there can''t be a screenshot, the match goes there without one.')
WHERE slug = 'safety-alerts' AND strpos(content, 'goes there without one') = 0;
