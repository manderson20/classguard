-- High Availability article: the connection between servers. Each replaces a
-- shipped sentence, and does nothing where it was edited.
UPDATE kb_articles SET content_version = '0.58.2', updated_at = NOW(), content = replace(replace(content,
  $kb$**After a failover,** the first server$kb$,
  $kb$**The connection between servers** is encrypted, and each server checks that it's talking to the right one. Every server says **Encrypted connection** in the list. If one says that the connection isn't encrypted yet, update every server to the same version. Nothing is sent to a server that can't be checked, but it keeps filtering.

**After a failover,** the first server$kb$),
  $kb$and enter this server's address and the token. The token works once, within 7 days.$kb$,
  $kb$and enter this server's address and the token. Copy all of the token, because it also holds this server's certificate. It works once, within 7 days. Both servers need the same version of ClassGuard.$kb$)
WHERE slug = 'ha-cluster';
