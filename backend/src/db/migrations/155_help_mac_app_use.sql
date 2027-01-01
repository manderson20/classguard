-- As in migration 107, only updated while it still has the text ClassGuard
-- shipped, so a school's edits are kept.
UPDATE kb_articles SET content_version = '0.47.0', updated_at = NOW(), content =
  replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(content,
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
    $kb$**Updates.** The app ships inside ClassGuard. After you update the server, each Mac installs the matching version by itself, usually within an hour of being online.$kb$,
    $kb$**Updates.** The app ships inside ClassGuard. After you update the server, each Mac installs the matching version by itself, usually within an hour of being online. Only ClassGuard restarts: other apps stay open, and ClassGuard never restarts a Mac.

**Update now.** Above the list of Macs, click **Update all now**, or tick some Macs first. They update within a minute, and students can't put it off. A Mac that is offline updates when it's back. The list shows which ones are done, offline or failed. It needs version 0.5.0 of the app and the **Update Macs now** permission.

**What doesn't need an update.** Blocked sites and policies reach Macs by themselves, usually within about 20 seconds. So do locks and blocked apps. None of them wait for an app update or a restart.

**When the website filter itself has a new version,** the old one keeps working until school is out by your bell schedule (without one: outside 7:00 to 17:00 on weekdays) and nobody is using the Mac, because connections can drop for a moment. **Update now** doesn't wait for that. Sometimes macOS wants a restart to finish. The list then says **Waiting for a restart** and since when.

**Students can't stop it.** ClassGuard starts again after a force-quit, and within about a minute if someone unloads or pauses it. An administrator of the Mac can still remove it.$kb$),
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
    $kb$- **Getting past a screen** — every staff member has their own code for that. See **Staff Override Codes**. Versions of the app before 0.5.0 had one shared staff unlock code, which no longer works.$kb$),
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

**The lock screen** shows the student your name and your message, in Chrome and on a Mac. Its only button is **Teacher Override**: click it, type your own override code and press Return. That ends this one lock, on all the student's devices and on this page. Your code works on any student's device, so you can help in another teacher's class. Find it under **Classroom > My Override Code** (see **Staff Override Codes**).

The toolbar also has **Launch Lesson**$kb$),
    $kb$**End Class** lifts Focus restrictions and unlocks locked screens.$kb$,
    $kb$**End Class** lifts Focus restrictions, unlocks locked screens and allows blocked Mac apps again.$kb$)
WHERE slug = 'my-classes' AND md5(content) = 'd8e5c21b0dfad3e4eae62368c0a4c642';

INSERT INTO kb_articles (slug, title, category, content, page_paths, content_version) VALUES (
  'mac-app-use', 'Mac App Use', 'Device Fleet',
  $kb$Shows which apps students use on their Macs, when, and for how long. It needs version 0.5.0 of the ClassGuard app.

**In use or Background.** Every app has one of two labels, and its own time for each:
- **In use**: the app was in front while someone was using the Mac.
- **Background**: the app was open behind another one in that time, and never in front. Only apps with an icon in the Dock are listed, and Finder isn't, because it's always open.

Use the list above the table to show only one kind, and click a column title to sort by it.

**Screen time** is the time in which an app was in front. Background apps never add to it, and two displays don't count twice. It counts while the screen is on and unlocked, and the keyboard, mouse or trackpad was used in the last 10 minutes. It stops right away when the Mac sleeps, the lid is closed or the screen locks. Choose 5 to 30 minutes under **Settings > DNS & Retention > Screen Time and App Use**. While an app keeps the screen on, such as a video, a call or a presentation, it counts for up to 2 hours without a touch. A Mac that was left on like that overnight doesn't count all night.

**What is saved.** Only the app's name and the times, never what is in its windows. Time in a browser counts as that browser. For websites, see **Browser History**.

**When.** Choose it under **Device Fleet > Mac App > App use**:
- **All the time** is the default, on and off campus.
- **School hours only** runs from the first to the last period of the student's bell schedule, by the Mac's own clock. There is no Mac screen time outside those hours.
- **Off** records nothing, and no Mac screen time. What was already saved stays until it is a year old.

The ClassGuard menu on the Mac says so while the school can see this. If a Mac's clock is wrong, it uses your server's time. A Mac that is offline sends its totals later, for up to 31 days.

**Whose Macs.** The time belongs to the student that Mosyle or Snipe-IT assigns the Mac to, whoever is signed in. A Mac that isn't assigned to anyone is listed by itself. Macs assigned to staff aren't recorded.

**Reading the page.** Pick a period, and a school or class if you want. Click a name to see that person's screen time for each day, then click a day to see when each app was in front. Those times are to the minute: if a student switched apps within one minute, the app used longest is shown.

This page is about Macs. **Screen Time** counts time in Chrome, on Chromebooks too, so the two can differ.

**Who can see it.** Teachers find it under **Classroom** and see their own students only. The page under **Device Fleet** shows everyone and needs the **Mac App Use** permission. Only super admins have it until you tick it for a role (see **Roles & Permissions**).

App use is deleted after a year.$kb$,
  '{/fleet/mac-app-use,/mac-app-use}', '0.47.0')
ON CONFLICT (slug) DO NOTHING;

INSERT INTO kb_articles (slug, title, category, content, page_paths, content_version) VALUES (
  'staff-override-codes', 'Staff Override Codes', 'Device Fleet',
  $kb$When a teacher locks a student's screen, the student sees who locked it and one button, **Teacher Override**. Every staff member has their own code for it, so it's always clear who unlocked a screen.

**Your own code.** Open **Classroom > My Override Code** and click **Make my code**. ClassGuard picks it, and no two people ever have the same one. Click **Show** to see it again. Capitals and dashes don't matter when you type it. If a student may have seen it, click **Make a new code**. The old one stops working, on Macs with the ClassGuard app within about a minute.

**On a locked screen,** click **Teacher Override**, type your code and press Return. It works on any student's device, not only your own students':
- **Chromebooks, and Chrome on PCs and Macs.** There, a lock covers the websites in Chrome. This needs version 0.0.34 of the ClassGuard extension.
- **Macs with the ClassGuard app** (version 0.5.0 or newer). There, a lock covers the whole Mac.

The student is unlocked on all their devices and on the class page.

**A code ends one lock.** If you or another teacher lock the student again, the screen is covered again and the code has to be typed again.

**On a Mac's setup screen,** press Control-Option-Command-U, type your code and press Return. Setup is paused for an hour. There is no button for it, so that students don't see one. This needs the **Pause Mac setup** permission, which is meant for tech staff.

**After 5 wrong codes** there is a wait of a minute.

**Without internet:**
- **In Chrome,** codes don't work, because only your ClassGuard server can check them. If a teacher unlocks the student in the meantime, Chrome unlocks when it's back online.
- **In the Mac app,** codes still work, as long as the Mac has reached your server since it was last started. Only the Mac itself unlocks then, and the use is reported when it's back online. A code that you replaced or turned off keeps working on a Mac until that Mac is online again.

**If a locked screen looks odd,** don't type your code there. A student could make a web page that looks like it. Unlock the student from the class page instead.

**Looking into what happened.** **Lock and override history** lists every lock and every code that was typed, also wrong ones. Find it on the student's page (**Users**, then click the student), and for all students on **Device Fleet > Staff Override Codes**.
- **For a lock:** who locked it, the class, the message, the devices the student had online, and how and when it ended: a teacher unlocked it, a code and whose, the class ended, or it was locked again. Locking a whole class adds a line for each student.
- **For a code:** whose it was, when, and on which device. **Unknown code** means that a Mac accepted a code, but the report doesn't match anyone's.
- **Viewing as** is shown when an administrator was using ClassGuard as that teacher.
- Filter by staff member and date, or by student, and click **Export** for a spreadsheet with up to 20,000 lines.
- Nobody can change or delete an entry. They are deleted after a year.
- **Still locked** means that nobody has unlocked it. A Mac with the ClassGuard app unlocks by itself after 2 hours, and that isn't listed.
- For locks from before version 0.47.0, there is no device, and sometimes no end.

**Replace** gives someone a new code, which only they can see. **Turn off** stops it, and they can't make a new one until you turn it on again. A code also stops working when the person's account is turned off.

**Who can do what** (see **Roles & Permissions**):
- **Device controls** — have a code for locked screens. Teachers have this.
- **Pause Mac setup** — use it on a Mac's setup screen too.
- **Staff Override Codes** — View shows who has a code. Edit replaces codes and turns them off. Nobody can see another person's code.
- **Lock and Override History** — see the history, on students' pages too.

Only super admins have the last three until you tick them for a role.

These codes don't open blocked websites. For that, see **Unblock Requests**.$kb$,
  '{/fleet/override-codes,/override-code}', '0.47.0')
ON CONFLICT (slug) DO NOTHING;
