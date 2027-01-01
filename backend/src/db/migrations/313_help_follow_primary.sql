-- High Availability help article: the other standbys follow a new primary.
UPDATE kb_articles SET content_version = '0.74.2', updated_at = NOW(), content = replace(content,
  $kb$Make a new invite to try again.

**HTTPS.**$kb$,
  $kb$Make a new invite to try again.

**Three or more servers.** When a standby becomes the primary, the other standbys copy the database from it by themselves, within about a minute. If one of them can't, High Availability says so beside its name. If it needs a fresh copy, make an invite on the new primary and join that server again. That replaces what is stored on it.

**HTTPS.**$kb$)
WHERE slug = 'ha-cluster';
