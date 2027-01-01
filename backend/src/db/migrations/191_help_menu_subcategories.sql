-- The long menu categories have subcategories (v0.54.0). Only adds to the
-- shipped sentence.
UPDATE kb_articles SET content_version = '0.54.0', updated_at = NOW(), content =
  replace(content,
    'to open its pages in a panel beside it. The icon',
    'to open its pages in a panel beside it. The pages are in alphabetical order, and the long categories are split under headings. The icon')
WHERE slug = 'dashboard' AND strpos(content, 'to open its pages in a panel beside it. The icon') > 0;
