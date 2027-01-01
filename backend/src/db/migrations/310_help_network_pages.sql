-- The DNS & Network pages in the new style: where buttons and tabs are now.
-- Only changes a sentence that is still the one ClassGuard shipped, so what a
-- school edited itself stays.
DO $$
DECLARE c TEXT[];
BEGIN
  FOREACH c SLICE 1 IN ARRAY ARRAY[
    ARRAY['radius',
      $kb$on the **Certificates** tab, enters$kb$,
      $kb$on the **Certificates** page, enters$kb$],
    ARRAY['radius',
      $kb$look at **Certificate requests** on that tab$kb$,
      $kb$look at **Certificate requests** on that page$kb$],
    ARRAY['ipam',
      $kb$**The tabs**$kb$,
      $kb$**The pages,** in the menu on the left. On a phone it is a list at the top.$kb$],
    ARRAY['ipam',
      $kb$Use CSV files on the **Subnets** tab.$kb$,
      $kb$Use CSV files on the **Subnets** page.$kb$],
    ARRAY['dhcp',
      $kb$**Turn on** and **Turn off** decide$kb$,
      $kb$**Turn On** and **Turn Off,** in the **⋯** menu of a subnet, decide$kb$],
    ARRAY['dns-logs',
      $kb$- **Why?** shows the rule that blocked it. **+ Allow** adds the site$kb$,
      $kb$- For a blocked website, **Show why it was blocked** in the **⋯** menu shows the rule. **Allow this domain** adds the site$kb$],
    ARRAY['dns-records',
      $kb$Then select it and click **+ Add Record**.$kb$,
      $kb$Then select it and click **Add Record**. The **Zone** button changes, exports or deletes the zone you selected.$kb$],
    ARRAY['network-infra',
      $kb$Ruckus controller, then click **Test**. You can add several.$kb$,
      $kb$Ruckus controller, then choose **Test** in its **⋯** menu. You can add several.$kb$],
    ARRAY['phone-system',
      $kb$**Import.** Click **Download Template**, fill$kb$,
      $kb$**Import.** Click **Template and Title**, choose **Download Template**, fill$kb$],
    ARRAY['passive-mode',
      $kb$A blue bar at the top reminds admins.$kb$,
      $kb$An orange bar at the top of every page reminds admins. It stays there until Passive Mode is off.$kb$],
    ARRAY['dashboard',
      $kb$Help is at the top right.$kb$,
      $kb$Help is at the top right.

In a table, the **⋯** button at the end of a row holds what you can do with it, such as editing or deleting.$kb$]
  ] LOOP
    UPDATE kb_articles SET content = replace(content, c[2], c[3]), content_version = '0.74.0', updated_at = NOW()
    WHERE slug = c[1] AND position(c[2] IN content) > 0 AND position(c[3] IN content) = 0;
  END LOOP;
END $$;
