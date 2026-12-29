-- Help for the column step of Import Website List (v0.32.1). Only updated while
-- the article still has its shipped text, as in migration 107.

UPDATE kb_articles SET content_version = '0.32.1', updated_at = NOW(), content = replace(content,
  $kb$ClassGuard finds the website and count columns. If$kb$,
  $kb$You see the first rows and ClassGuard's guess for the website, count and category columns, and can change each one. Column names, order and separators don't matter, and other columns aren't used. If$kb$)
WHERE slug = 'import-websites' AND md5(content) = 'bceea73df902c45d791fdfffd9a1aff4';
