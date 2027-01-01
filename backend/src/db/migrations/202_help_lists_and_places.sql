-- Downloaded lists in Chrome, and policies for at school and at home (v0.57.3).
-- Only replaces shipped text.
UPDATE kb_articles SET content_version = '0.57.3', updated_at = NOW(), content = replace(replace(content,
  '- **Categories:** block, allow or monitor whole categories.',
  '- **Categories:** block, allow or monitor whole categories. In Chrome this counts at school and at home: it asks ClassGuard about each site as a page opens. If ClassGuard can''t be reached, sites it already blocked on that device stay blocked, and other sites open.'),
  'Choose **On-Campus only** or **Off-Campus only** to filter differently at school and at home.',
  'Choose **On-Campus only** or **Off-Campus only** to filter differently at school and at home. A device is at school when its address is in a subnet listed under **IP Address Management**. If devices at school reach ClassGuard from your public address, add that address there as well. Chrome follows a change of place within about a minute.')
WHERE slug = 'policies' AND strpos(content, '- **Categories:** block, allow or monitor whole categories.') > 0;
