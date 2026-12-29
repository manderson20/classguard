-- Help article: the site loads the new version by itself after an update (v0.42.1).
-- As in migration 107, only updated while it still has its shipped text, so a
-- school's edits are kept.

UPDATE kb_articles SET content_version = '0.42.1', updated_at = NOW(), content = replace(content,
  $kb$- When it's done, click **Reload to use it** to get the new version of the admin site.$kb$,
  $kb$- When every server is done, open pages that show the progress bar load the new version by themselves. A page you've clicked or typed on stays as it is, so you don't lose anything, and loads the new version when you open another page. To get it right away, click **Reload now**.$kb$)
WHERE slug = 'system-updates' AND md5(content) = '40fab46429189599da34071ef9679100';
