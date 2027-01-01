-- The menu on small screens. Only changed where the article still has the
-- sentence ClassGuard shipped.
UPDATE kb_articles SET content_version = '0.69.1', updated_at = NOW(), content = replace(content,
    $kb$and each browser remembers the choice.$kb$,
    $kb$and each browser remembers the choice. On a phone, a tablet or a narrow window the menu is folded away: click the button with three lines at the top left to open it. Help is at the top right.$kb$)
WHERE slug = 'dashboard' AND position($kb$and each browser remembers the choice.$kb$ IN content) > 0
  AND position('the button with three lines' IN content) = 0;
