-- High Availability article: joining needs no Terminal. Each replaces a shipped
-- sentence, and does nothing where it was edited.
UPDATE kb_articles SET content_version = '0.72.2', updated_at = NOW(), content = replace(replace(replace(content,
  $kb$add it again as described below and check both boxes. That replaces$kb$,
  $kb$add it again as described below. That replaces$kb$),
  $kb$Both servers need the same version of ClassGuard.

**HTTPS.**$kb$,
  $kb$Both servers need the same version of ClassGuard.

Joining deletes everything stored on the new server and replaces it with a copy from the primary, so the page asks you to confirm. The new server does the rest by itself: it copies the database, the keys and the settings, and restarts as a standby. That takes a few minutes, or longer with a lot of history. Then sign in with your account from the primary. If something goes wrong, the new server goes back to how it was, and the page says why. Make a new invite to try again.

**HTTPS.**$kb$),
  $kb$and renews it, so the site opens securely.$kb$,
  $kb$and renews it, so the site opens securely. Every server gets the certificate and the domain name within a few minutes.$kb$)
WHERE slug = 'ha-cluster';
