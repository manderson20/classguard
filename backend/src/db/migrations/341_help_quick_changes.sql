-- The pages for quick changes: where buttons are now. Only changes a sentence
-- that is still the one ClassGuard shipped, so what a school edited itself stays.
DO $$
DECLARE c TEXT[];
BEGIN
  FOREACH c SLICE 1 IN ARRAY ARRAY[
    ARRAY['unblock-requests',
      $kb$click **+ Code** and choose how long$kb$,
      $kb$choose **Generate Override Code** in its **⋯** menu, and how long$kb$],
    ARRAY['users',
      $kb$1. Click **+ Add Local User**.$kb$,
      $kb$1. Click **Add Local User**.$kb$],
    ARRAY['users',
      $kb$a **Generate Parent Filter Report** button covering$kb$,
      $kb$**Generate Parent Filter Report** under **More Actions**, covering$kb$],
    ARRAY['screen-time',
      $kb$click **Generate Parent Filter Report**.$kb$,
      $kb$choose **Generate Parent Filter Report** under **More Actions**.$kb$],
    ARRAY['browser-history',
      $kb$click **Full history**.$kb$,
      $kb$click **Full History**.$kb$],
    ARRAY['system-updates',
      $kb$click **Update now** and confirm.$kb$,
      $kb$click **Update Now** and confirm.$kb$],
    ARRAY['system-updates',
      $kb$the update stops and **Update history** says why.$kb$,
      $kb$the update stops and **Update History** says why.$kb$],
    ARRAY['system-updates',
      $kb$**Update history** lists finished$kb$,
      $kb$**Update History** lists finished$kb$]
  ] LOOP
    UPDATE kb_articles SET content = replace(content, c[2], c[3]), content_version = '0.76.0', updated_at = NOW()
    WHERE slug = c[1] AND position(c[2] IN content) > 0;
  END LOOP;
END $$;
