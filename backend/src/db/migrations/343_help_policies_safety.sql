-- The Policies & Safety pages: where buttons are now. Only changes a sentence that is
-- still the one ClassGuard shipped, so what a school edited itself stays.
DO $$
DECLARE c TEXT[];
BEGIN
  FOREACH c SLICE 1 IN ARRAY ARRAY[
    ARRAY['blocklists',
      $kb$1. Click **+ Add Blocklist**, enter$kb$,
      $kb$1. Click **Add Blocklist**, enter$kb$],
    ARRAY['blocklists',
      $kb$2. Sync it, and make sure it says **Active**.
3. Click **Assign** and choose$kb$,
      $kb$2. In its **⋯** menu, choose **Sync**, then **Enable**, and make sure it says **Active**.
3. In the same menu, choose **Assign** and then$kb$],
    ARRAY['chat-audit',
      $kb$Filter by student or teacher. For$kb$,
      $kb$Filter by the name or email address of a student or teacher, or by date. For$kb$],
    ARRAY['categories',
      $kb$that policies can block, allow or just watch.$kb$,
      $kb$that policies can block or allow.$kb$],
    ARRAY['categories',
      $kb$**Block** stops it, **Allow** opens it even if a blocklist has the site, and **Monitor** records it without blocking.$kb$,
      $kb$**Block** stops it, and **Allow** opens it even if a blocklist has the site. Change or remove a rule in its **⋯** menu.$kb$],
    ARRAY['categories',
      $kb$and **Sync Now** does it right away.$kb$,
      $kb$and **Sync All Sources** does it right away. For one list, use **Sync Now** in its **⋯** menu.$kb$],
    ARRAY['categories',
      $kb$use **Import website list**.$kb$,
      $kb$use **Import Website List**.$kb$],
    ARRAY['device-view-audit',
      $kb$Filter by the person who looked, the person they looked at, or the action.$kb$,
      $kb$Filter by the name or email address of the person who looked or the person they looked at, or by the action.$kb$],
    ARRAY['filter-groups',
      $kb$2. Click **+ New Filter Group**, name$kb$,
      $kb$2. Click **New Filter Group**, name$kb$],
    ARRAY['groups',
      $kb$Click **+ New Group**, then$kb$,
      $kb$Click **New Group**, then$kb$],
    ARRAY['policies',
      $kb$**+ Add Blocklist or Websites**$kb$,
      $kb$**Add Blocklist or Websites**$kb$],
    ARRAY['site-review',
      $kb$- **Needs review:** pick$kb$,
      $kb$- **Needs Review:** pick$kb$]
  ] LOOP
    UPDATE kb_articles SET content = replace(content, c[2], c[3]), content_version = '0.78.0', updated_at = NOW()
    WHERE slug = c[1] AND position(c[2] IN content) > 0;
  END LOOP;
END $$;
