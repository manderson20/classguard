-- As in migration 107, only updated while it still has the text ClassGuard
-- shipped, so a school's edits are kept.
UPDATE kb_articles SET content_version = '0.41.0', updated_at = NOW(), content =
  replace(replace(replace(replace(replace(replace(content,
    $kb$- Updates itself to match your server.

It doesn't send screens or app use to the server yet.$kb$,
    $kb$- Records which apps are used, and for how long (see **Mac App Use**). Needs version 0.5.0 of the app.
- Updates itself to match your server.

It doesn't send screens to the server yet.$kb$),
    $kb$- **Keep the app up to date** — see$kb$,
    $kb$- **App use** — records which apps are used all the time (the default), during school hours only, or not at all.
- **Keep the app up to date** — see$kb$),
    $kb$Keep the profile and installer private$kb$,
    $kb$**Each Mac has its own key.** From version 0.5.0, a Mac makes a key when the app is installed, and the server keeps the first one it sees. After that, nothing else can report as that Mac. If you erase a Mac or reinstall the app, the list shows **Key doesn't match** and the Mac's reports are ignored, also where it is if it's lost. Click **Allow new key** to accept it. If you didn't erase it, find out who has the Mac first.

Keep the profile and installer private$kb$),
    $kb$its macOS and app versions, whether$kb$,
    $kb$its macOS and app versions, its uptime (the time since it last restarted, including sleep), whether$kb$),
    $kb$need the **Mac App** permission to open this page (see$kb$,
    $kb$need the **Mac App** permission to open this page, and **Mac App Use** to see the reports (see$kb$),
    $kb$Download the profile again after changing the unlock code, so Macs that start up offline have the new one.$kb$,
    $kb$Download the profile again after changing the unlock code or what the setup screen waits for, so Macs that start up offline have the new settings.$kb$)
WHERE slug = 'mac-app' AND md5(content) = '5708267f167fd3242abb7949d56eb861';

INSERT INTO kb_articles (slug, title, category, content, page_paths, content_version) VALUES (
  'mac-app-use', 'Mac App Use', 'System',
  $kb$Shows which apps students use on their Macs, and for how long. It needs version 0.5.0 of the ClassGuard app.

**What is recorded.** The app in front, while someone is using the Mac: the keyboard, mouse or trackpad was used in the last 5 minutes and the screen isn't locked. Watching a long video without touching the Mac counts as idle after 5 minutes. Only the app's name and the time are saved, never what is in its windows. Time in a browser counts as that browser. For websites, see **Browser History**.

**When.** Choose it under **Device Fleet > Mac App > App use**:
- **All the time** is the default, on and off campus.
- **School hours only** runs from the first to the last period of the student's bell schedule, by the Mac's own clock.
- **Off** records nothing. What was already saved stays until it is a year old.

The ClassGuard menu on the Mac says when the school can see which apps are used. A Mac that is offline sends its totals later, for up to 31 days.

**Whose Macs.** The time belongs to the student that Mosyle or Snipe-IT assigns the Mac to, whoever is signed in. A Mac that isn't assigned to anyone is listed by itself. Macs assigned to staff aren't recorded.

**Reading the page.** Pick a period, and a school or class if you want. Click a name to see only that person's apps.

**Who can see it.** Teachers find it under **Classroom** and see their own students only. The page under **Device Fleet** shows everyone and needs the **Mac App Use** permission. Only super admins have it until you tick it for a role (see **Roles & Permissions**).

App use is deleted after a year.$kb$,
  '{/fleet/mac-app-use,/mac-app-use}', '0.41.0')
ON CONFLICT (slug) DO NOTHING;
