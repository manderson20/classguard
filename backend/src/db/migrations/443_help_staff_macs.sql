-- Help for policies for staff on Macs, in every app. Only in text a school hasn't changed.
UPDATE kb_articles a SET content = replace(a.content, t.old, t.new), content_version = '0.101.0', updated_at = NOW()
FROM (VALUES
  ('mac-app',
   $kb$It never filters Macs assigned to staff, Macs assigned to nobody,$kb$,
   $kb$On a Mac assigned to staff, it follows their [policy for staff](/help/staff-policies) and saves nothing about the sites. Without such a policy, staff Macs aren't filtered.
- It never filters Macs assigned to nobody,$kb$)
) AS t(slug, old, new) WHERE a.slug = t.slug AND strpos(a.content, t.old) > 0;

DO $do$
DECLARE
  edit RECORD;
BEGIN
  FOR edit IN SELECT * FROM (VALUES
    ($kb$One for staff filters Chrome on the school's computers, such as when a staff member takes one home. Without a policy for staff, nothing is filtered for them in Chrome.$kb$,
     $kb$One for staff filters Chrome on the school's computers, and every app on Macs with the ClassHawk app, such as when a staff member takes one home. Without a policy for staff, nothing is filtered for them there.$kb$),
    ($kb$Chrome follows within about a minute.$kb$,
     $kb$Chrome follows within about a minute.

**Macs, in every app.** Chrome's extension only works in Chrome. The ClassHawk Mac app also filters Safari, Firefox and every other app.
1. Under **Device Fleet > Mac App**, turn on **Filter Websites in Every App** and save. This is one switch for students and staff.
2. Download the profile again, and push the profile and the app to the staff Macs too.
3. Make sure each Mac is assigned to its staff member in your device management or inventory. That tells ClassHawk whose policy counts. A Mac assigned to nobody isn't filtered.

- It blocks whole sites, not single pages. Parts of other pages that come from a blocked site are blocked too.
- Administrators of the Mac are filtered too, because many staff are.
- In another browser, a short message says that the site is blocked. To ask for it, open it in Chrome.
- It also blocks iCloud Private Relay, which would hide every site from the filter.
- The app never locks a staff Mac, shows no setup screen there and doesn't record app use. If you keep the location of Macs **all the time**, that includes staff Macs.$kb$),
    ($kb$ClassHawk doesn't save what they open in Chrome: blocked pages are only counted per day, without names or sites.$kb$,
     $kb$ClassHawk doesn't save what they open in Chrome or on a Mac with the app: what is blocked is only counted per day, without names or sites.$kb$),
    ($kb$It works in Chrome only, not in other browsers or apps, and not in an Incognito window unless the extension is allowed there.$kb$,
     $kb$On Chromebooks and PCs it works in Chrome only, and so it does on Macs without the app. In an Incognito window the extension has to be allowed.$kb$),
    ($kb$If Chrome can't reach ClassHawk, sites it hasn't checked before open.$kb$,
     $kb$If a computer can't reach ClassHawk, sites it hasn't checked before open.$kb$)
  ) AS t(old, new) LOOP
    UPDATE kb_articles SET content = replace(content, edit.old, edit.new), content_version = '0.101.0', updated_at = NOW()
    WHERE slug = 'staff-policies' AND strpos(content, edit.old) > 0;
  END LOOP;
END $do$;
