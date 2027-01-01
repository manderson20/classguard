-- Codes now open the site in Chrome too. Only replaces shipped text.
UPDATE kb_articles SET content_version = '0.58.3', updated_at = NOW(), content = replace(content,
  'It works once, on the device where they enter it.',
  'It works once, and opens the site and everything under it, in Chrome wherever that student signs in, until the time is up. You can close it early under **Open now**. On a device where ClassGuard doesn''t know who is using it, such as an iPad, it opens the site on that device only. A code opens nothing during a class that only allows some sites, in the Penalty Box or during a locked test.')
WHERE slug = 'unblock-requests';
