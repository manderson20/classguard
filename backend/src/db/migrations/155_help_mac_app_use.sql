-- As in migration 107, only updated while it still has the text ClassGuard
-- shipped, so a school's edits are kept.
UPDATE kb_articles SET content_version = '0.47.0', updated_at = NOW(), content =
  replace(replace(replace(replace(replace(replace(replace(replace(replace(content,
    $kb$Screen Recording permission, then goes away by itself. This is off by default.$kb$,
    $kb$Screen Recording permission, then goes away by itself. This is off by default. From version 0.5.0 it's a checklist: each thing your school asks for gets a green check mark when it's on, or has a button that opens the right setting, with numbered steps. ClassGuard's menu in the menu bar shows the same.$kb$),
    $kb$- Updates itself to match your server.

It doesn't send screens or app use to the server yet.$kb$,
    $kb$- Records which apps are used, and for how long (see **Mac App Use**). Needs version 0.5.0 of the app.
- Lets teachers lock the whole Mac, block apps and see the whole screen in Live View (see **My Classes**). Needs version 0.5.0 of the app.
- Updates itself to match your server.

The shield in the Mac's menu bar turns into an eye while someone is looking at the screen. Screens are shown live and never saved.$kb$),
    $kb$- **Keep the app up to date** — see$kb$,
    $kb$- **Close browsers other than Google Chrome** — closes Safari, Firefox and other browsers on Macs assigned to students, because ClassGuard only filters single pages in Chrome. Off by default. Nothing is closed on a Mac without Chrome.
- **Filter websites in every app** — see **Filtering websites in every app** below. Off by default.
- **App use** — records which apps are used all the time (the default), during school hours only, or not at all.
- **Keep the app up to date** — see$kb$),
    $kb$Keep the profile and installer private$kb$,
    $kb$**Filtering websites in every app.** The Chrome extension only works in Chrome. With this on, the app also blocks whole sites in Safari, Firefox and every other app, on and off campus. It follows the student's own policy, blocked categories and blocklists.
- **To turn it on,** tick it and save, then download the profile again and push it with your MDM. With that profile, macOS shouldn't ask anyone for permission. The list of Macs then shows **Site filter: On**.
- **It sees site names, not pages.** It can block a site, but not one video or search on it. Keep the Chrome extension for that.
- **Focus, the penalty box, locked tests and policies that only allow listed sites** limit browsers other than Chrome, where the extension already does it. Other apps keep the normal rules, because they connect to many sites nobody would list. A page that is allowed can look incomplete in Safari then, because its parts come from other sites.
- **Some sites can hide their name** from any filter like this, and those aren't blocked. iCloud Private Relay would hide all of them, so it is blocked.
- A connection that was already open isn't cut off. New rules count within about 20 seconds for everything opened after that.
- Without a connection to your ClassGuard server, the filter lets everything through. The Chrome extension and your school's DNS filter still work as before.
- Blocked sites are in the DNS logs and reports, under the student. Sites that were allowed aren't recorded.
- It never filters Macs assigned to staff, Macs assigned to nobody, Macs marked **Never cover**, or administrators of the Mac (unless you cover those too).

**Each Mac has its own key.** From version 0.5.0, a Mac makes a key when the app is installed, and the server keeps the first one it sees. After that, nothing else can report as that Mac. If you erase a Mac or reinstall the app, the list shows **Key doesn't match** and the Mac's reports are ignored, also where it is if it's lost. Click **Allow new key** to accept it. If you didn't erase it, find out who has the Mac first.

Keep the profile and installer private$kb$),
    $kb$its macOS and app versions, whether$kb$,
    $kb$its macOS and app versions, its uptime (the time since it last restarted, including sleep), whether$kb$),
    $kb$need the **Mac App** permission to open this page (see$kb$,
    $kb$need the **Mac App** permission to open this page, and **Mac App Use** to see the reports (see$kb$),
    $kb$Download the profile again after changing the unlock code, so Macs that start up offline have the new one.$kb$,
    $kb$Download the profile again after changing what the setup screen waits for, so Macs that start up offline have the new settings.

**File names.** The downloads carry the app's version, like `ClassGuard_Mac_App_v0.5.0.pkg` and `ClassGuard_MDM_Profile_v0.5.0-1.mobileconfig`. The last number of the profile goes up when its settings have changed. Your MDM and the Mac's list of profiles show the same number, so you can see which one is installed. The page says when the profile has changed since the last download. A new profile replaces the old one on the Mac.$kb$),
    $kb$- **Staff unlock code** — pauses the setup screen on one Mac for an hour, even without Wi-Fi. It isn't shown again after you save it, so write it down.$kb$,
    $kb$- **Getting past a screen** — every staff member has their own code for that. See **Mac Override Codes**. Versions of the app before 0.5.0 had one shared staff unlock code, which no longer works.$kb$),
    $kb$The staff unlock code gets you past that.$kb$,
    $kb$Sign in to the Mac as an administrator, or connect it to the internet: the setup screen's buttons open System Settings, where you can also choose a Wi-Fi network.

**When a permission can't be turned on,** tech staff can press Control-Option-Command-U on the setup screen and type their own override code. Setup is then paused for an hour. Students don't see a button for it. This needs the **Pause Mac setup** permission.$kb$)
WHERE slug = 'mac-app' AND md5(content) = '5708267f167fd3242abb7949d56eb861';

UPDATE kb_articles SET content_version = '0.47.0', updated_at = NOW(), content =
  replace(replace(content,
    $kb$The toolbar also has **Launch Lesson**$kb$,
    $kb$**Lock All** / **Unlock All** locks everyone in the class, or only the students you ticked. It leaves out staff.

**Macs with the ClassGuard app** (version 0.5.0 or newer). A card says **Lock Mac** when the app is running.
- **Lock** then covers the whole Mac, not only Chrome. The student's work stays open. The Mac unlocks when you click **Unlock** or end the class, and by itself after 2 hours.
- **Block Apps** closes an app and keeps it closed for as long as you choose, up to 4 hours, or until you end the class. It's for the whole class, or for the students you ticked. The student is asked to save first. Pick from the apps that are open now or were used in the last 30 days.
- **Show Screens** and **Live View** show the whole Mac screen instead of only the Chrome tab. This needs the Screen Recording permission on the Mac.

These never apply to Macs assigned to staff, to Macs marked **Never cover** under **Device Fleet > Mac App**, or while an administrator of the Mac is signed in (unless your school covers those too).

**Teacher Override** is the only button on a locked Mac. Click it, type your own override code and press Return. The Mac unlocks, and so do Chrome and the card on this page. Your code works on any student's Mac, so you can help in another teacher's class. Find it under **Classroom > My Mac Override Code** (see **Mac Override Codes**).

The toolbar also has **Launch Lesson**$kb$),
    $kb$**End Class** lifts Focus restrictions and unlocks locked screens.$kb$,
    $kb$**End Class** lifts Focus restrictions, unlocks locked screens and allows blocked Mac apps again.$kb$)
WHERE slug = 'my-classes' AND md5(content) = 'd8e5c21b0dfad3e4eae62368c0a4c642';

INSERT INTO kb_articles (slug, title, category, content, page_paths, content_version) VALUES (
  'mac-app-use', 'Mac App Use', 'Device Fleet',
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
  '{/fleet/mac-app-use,/mac-app-use}', '0.47.0')
ON CONFLICT (slug) DO NOTHING;

INSERT INTO kb_articles (slug, title, category, content, page_paths, content_version) VALUES (
  'mac-override-codes', 'Mac Override Codes', 'Device Fleet',
  $kb$Every staff member has their own code for getting past a locked Mac, so it's always clear who did it. It needs version 0.5.0 of the ClassGuard app.

**Your own code.** Open **Classroom > My Mac Override Code** and click **Make my code**. ClassGuard picks it, and no two people ever have the same one. Click **Show** to see it again. Capitals and dashes don't matter when you type it. If a student may have seen it, click **Make a new code**. The old one stops working within about a minute.

**On a Mac a teacher locked,** click **Teacher Override**, type your code and press Return. It works on any student's Mac, not only your own students'. The Mac, Chrome and the card on the class page unlock. A teacher can lock it again at any time.

**On the setup screen,** press Control-Option-Command-U, type your code and press Return. Setup is paused for an hour. There is no button for it, so that students don't see one. This needs the **Pause Mac setup** permission, which is meant for tech staff.

**After 5 wrong codes** in a row, the Mac waits a minute before it takes another one.

**Without internet,** codes still work, as long as the Mac has reached your ClassGuard server since it was last started. Only the Mac itself unlocks then, and the use is reported when it's back online. A code that you replaced or turned off keeps working on a Mac until that Mac is online again.

**Who used which code.** **Device Fleet > Mac Override Codes** lists who has a code, and every code that was typed on a Mac: who, which student's Mac, when and on which screen. Wrong codes are listed too. **Unknown code** means that the Mac accepted a code, but the report doesn't match anyone's. Uses are kept for a year.

**Replace** gives someone a new code, which only they can see. **Turn off** stops it, and they can't make a new one until you turn it on again. A code also stops working when the person's account is turned off.

**Who can do what** (see **Roles & Permissions**):
- **Device controls** — have a code for locked Macs. Teachers have this.
- **Pause Mac setup** — use it on the setup screen too.
- **Mac Override Codes** — View shows the lists. Edit replaces codes and turns them off. Nobody can see another person's code.

Only super admins have the last two until you tick them for a role.$kb$,
  '{/fleet/override-codes,/override-code}', '0.47.0')
ON CONFLICT (slug) DO NOTHING;
