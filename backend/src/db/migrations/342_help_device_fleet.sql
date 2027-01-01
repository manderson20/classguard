-- The Device Fleet pages: where buttons are now. Only changes a sentence that is
-- still the one ClassGuard shipped, so what a school edited itself stays.
DO $$
DECLARE c TEXT[];
BEGIN
  FOREACH c SLICE 1 IN ARRAY ARRAY[
    ARRAY['mac-app',
      $kb$ClassGuard for Mac is an app for student Macs that you download and manage from this page.$kb$,
      $kb$ClassGuard for Mac is an app for student Macs that you download and manage from this page. It has three tabs: **Macs**, **Settings** and **Install**.$kb$],
    ARRAY['mac-app',
      $kb$**Update now.** Above the list of Macs, click **Update All Now**$kb$,
      $kb$**Update now.** On the **Macs** tab, click **Update All Now**$kb$],
    ARRAY['mac-app',
      $kb$- a Mac you mark **Never Cover** in the list.$kb$,
      $kb$- a Mac you mark **Never Cover** in its **⋯** menu.$kb$],
    ARRAY['mac-app',
      $kb$The list of Macs then shows **Site filter: On**.$kb$,
      $kb$The list of Macs then shows **On** under **Site Filter**.$kb$],
    ARRAY['mac-app',
      $kb$the list shows **Key doesn't match** and$kb$,
      $kb$the list shows **Key Doesn't Match** and$kb$],
    ARRAY['mac-app',
      $kb$**Macs with ClassGuard** lists each Mac$kb$,
      $kb$The **Macs** tab lists each Mac$kb$],
    ARRAY['mac-app-use',
      $kb$**Device Fleet > Mac App > App use**$kb$,
      $kb$**Device Fleet > Mac App > Settings > App Use**$kb$],
    ARRAY['pc-app',
      $kb$Set the server address under **Device Fleet > Mac App** first. Then open **Device Fleet > Windows & Linux App** and download the installer.$kb$,
      $kb$Set the server address under **Device Fleet > Mac App > Settings** first. Then open **Device Fleet > Windows & Linux App > Install** and download the installer.$kb$],
    ARRAY['pc-app',
      $kb$and computers you mark **Never Lock** in the list.$kb$,
      $kb$and computers you mark **Never Lock** in their **⋯** menu.$kb$],
    ARRAY['pc-app',
      $kb$Change them under **Device Fleet > Mac App**.$kb$,
      $kb$Change them under **Device Fleet > Mac App > Settings**.$kb$],
    ARRAY['pc-app',
      $kb$Then remove the computer from the list.$kb$,
      $kb$Then choose **Remove** in its **⋯** menu.$kb$],
    ARRAY['device-fleet',
      $kb$You can also disable devices, turn them back on, or deprovision them.$kb$,
      $kb$You can also tick devices to disable them. Choose **Disabled** in the list of Google statuses to turn them back on or deprovision them.$kb$],
    ARRAY['cross-system-sync',
      $kb$**Reports.** Each run lists$kb$,
      $kb$**Reports.** **Current Gaps** shows what the next run would do. **Run Report** is about the latest run, and a click on a date under **History** opens an older one. Each run lists$kb$],
    ARRAY['staff-override-codes',
      $kb$**Replace** gives someone a new code$kb$,
      $kb$In a person's **⋯** menu, **Replace Code** gives them a new code$kb$]
  ] LOOP
    UPDATE kb_articles SET content = replace(content, c[2], c[3]), content_version = '0.77.0', updated_at = NOW()
    WHERE slug = c[1] AND position(c[2] IN content) > 0;
  END LOOP;
END $$;
