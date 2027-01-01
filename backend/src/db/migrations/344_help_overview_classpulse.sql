-- The ClassPulse pages: where buttons are now. Only changes a sentence that is still the
-- one ClassGuard shipped, so what a school edited itself stays.
DO $$
DECLARE c TEXT[];
BEGIN
  FOREACH c SLICE 1 IN ARRAY ARRAY[
    ARRAY['classpulse',
      $kb$click **+ New Lesson**. Add slides$kb$,
      $kb$click **New Lesson**. Add slides$kb$],
    ARRAY['classpulse',
      $kb$Use folders and tags in the library. **Share** lets one person or all staff see and copy a lesson.$kb$,
      $kb$Use folders and tags in the library. The **⋯** button at the end of a lesson's row holds the rest: **Duplicate**, **Move to Folder**, **Archive**, **Delete**, and **Share with Staff**, which lets one person or all staff see and copy the lesson.$kb$]
  ] LOOP
    UPDATE kb_articles SET content = replace(content, c[2], c[3]), content_version = '0.79.0', updated_at = NOW()
    WHERE slug = c[1] AND position(c[2] IN content) > 0;
  END LOOP;
END $$;
