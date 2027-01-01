-- A class that allows only some websites no longer opens the school policy's own
-- allow list. Only replaces shipped text.
UPDATE kb_articles SET content_version = '0.67.4', updated_at = NOW(), content = replace(content,
  'Websites your school always allows stay open in every class.',
  'Websites that your school''s policy allows stay closed in a class that allows only some websites, unless they are on your list. Google sign-in and the websites your district always allows stay open.')
WHERE slug = 'my-filters' AND content LIKE '%Websites your school always allows stay open in every class.%';

UPDATE kb_articles SET content_version = '0.67.4', updated_at = NOW(), content = replace(content,
  'Use it only for sites that must never be blocked.',
  'In Chrome, they also stay open during a class that allows only some websites. Use it only for sites that must never be blocked.')
WHERE slug = 'ai-classifier' AND content LIKE '%- **Global Allowlist:**%Use it only for sites that must never be blocked.%';
