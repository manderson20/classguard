-- AI Classifier article: bookmarks are shown, not added to the allowlist. Does
-- nothing where the sentence was edited.
UPDATE kb_articles SET updated_at = NOW(), content = replace(content,
  'Bookmarks you manage in Google Admin are added by themselves.',
  '**Show Google Managed Bookmarks** lists the websites you bookmark for people in Google Admin, for each organizational unit. It adds nothing to the list. Bookmarks set for a Google group are not shown. If Google refuses, the page lists the steps to do in Google.')
WHERE slug = 'ai-classifier' AND position('Bookmarks you manage in Google Admin are added by themselves.' IN content) > 0;
