-- Help for the Windows and Linux app. Other articles are only changed where
-- they still have a sentence ClassGuard shipped.
INSERT INTO kb_articles (slug, title, category, page_paths, content_version, content) VALUES
('pc-app', 'Windows & Linux App', 'Device Fleet', ARRAY['/fleet/pc-app'], '0.69.0', $kb$ClassGuard for Windows and Linux runs on student computers that aren't Chromebooks or Macs. It does for them what the Mac app does for Macs, so a class with different computers works as one.

**What it does**
- Lets teachers lock the whole computer, block apps and see the whole screen in Live View (see **My Classes**).
- Records which apps are used, and for how long (see **App Use**), and counts as screen time.
- Can close browsers other than Google Chrome.
- Updates itself to match your server, and never restarts the computer.

**What it doesn't do.** It doesn't filter websites. That is still the job of the ClassGuard extension in Chrome and of your network filter, so keep both. It can't find a lost computer, and it needs no permissions from the student, so there is no setup screen.

**What it needs**
- **Windows:** Windows 10 or 11 on an Intel or AMD processor.
- **Linux:** an Intel or AMD processor, systemd, and a desktop that uses X11. Many new versions, such as Ubuntu with its standard desktop, use Wayland instead. Wayland doesn't let any app lock or show the screen. ClassGuard can't work there, and the list of computers says so. Choose a desktop with X11, such as Linux Mint's.

**Installing.** Set the server address under **Device Fleet > Mac App** first. Then open **Device Fleet > Windows & Linux App** and download the installer. It already knows your server.
- **Windows:** open it and allow it as an administrator. To install on many computers, run it as an administrator with `/quiet` after its name, for example from Group Policy or Microsoft Intune.
- **Linux:** run `sudo sh install-classguard.sh`.

Keep the installers private. They contain the key your computers use to connect.

**Who is using the computer.** The app goes by who is signed in, because school computers are often shared.
- If the person signs in with their school email address, ClassGuard knows them by it.
- If the sign-in is only a name, turn on **Also recognize students by their sign-in name**. The name has to be the same as the part before the @ of exactly one ClassGuard account.
- If ClassGuard can't tell, it uses the student that your inventory assigns the computer to.
- If it is someone else, such as an administrator or an email address that ClassGuard doesn't know, teachers can't lock the computer and nothing is recorded.

The list of computers shows who is signed in, and whom ClassGuard takes them for.

**Who is never locked.** Staff, anyone with an administrator account on that computer, students in a Google OU set to never lock, and computers you mark **Never lock** in the list. So students need standard accounts, not administrator accounts.

**Settings**
- **Close browsers other than Google Chrome** is off by default. It follows **Passive Mode**.
- **App use** and the server address are shared with the Mac app. Change them under **Device Fleet > Mac App**.
- **Keep the app up to date** installs the version that came with your server, usually within an hour of being online.

**A locked screen** shows who locked it, and one button, **Teacher Override**. Staff type their own code there (see **Staff Override Codes**). It also works without internet. A lock ends by itself after 2 hours.

**When someone is looking,** the shield near the clock turns into an eye. Click the shield to read what the school can see.

**Students can't stop it** with a standard account. It starts again by itself. On Linux, someone who knows how can still leave the desktop for a text screen with Control-Alt-F3. That only helps with an account that can sign in there.

**Blocking an app in a mixed class.** Common apps, such as Discord, Spotify, Roblox and Microsoft Word, are blocked on every kind of computer at once. Other apps are blocked on the kind of computer where you picked them.

**To remove it,** uninstall ClassGuard under **Settings > Apps** on Windows, or run `sudo /opt/classguard/classguard uninstall` on Linux. Then remove the computer from the list.

**If the list says the key doesn't match,** something reported as this computer without its own key. After wiping a computer that is normal: click **Allow new key**.

**Permissions** (see **Roles & Permissions**). **Windows & Linux App** has View for the page, Edit for settings and installers, and Delete to remove a computer. **Update Windows & Linux PCs now** is separate. Only super admins have them until you tick them for a role.$kb$)
ON CONFLICT (slug) DO NOTHING;

UPDATE kb_articles SET title = 'App Use' WHERE slug = 'mac-app-use' AND title = 'Mac App Use';
UPDATE kb_articles SET content_version = '0.69.0', updated_at = NOW(), content =
  replace(replace(replace(replace(content,
    $kb$Shows which apps students use on their Macs, when, and for how long. It needs version 0.5.0 of the ClassGuard app.$kb$,
    $kb$Shows which apps students use on Macs and on Windows and Linux computers, when, and for how long. They need the ClassGuard app (on Macs, version 0.5.0 or newer).$kb$),
    $kb$A Mac that isn't assigned to anyone is listed by itself. Macs assigned to staff aren't recorded.$kb$,
    $kb$A Mac that isn't assigned to anyone is listed by itself. Macs assigned to staff aren't recorded.

**On Windows and Linux,** the time belongs to the student who is signed in (see **Windows & Linux App**). Nothing is recorded for staff, administrators or anyone ClassGuard doesn't know. **Background** lists apps with a window.$kb$),
    $kb$This page is about Macs. **Screen Time**$kb$, $kb$This page is about the ClassGuard app. **Screen Time**$kb$),
    $kb$needs the **Mac App Use** permission$kb$, $kb$needs the **App Use on Computers** permission$kb$)
WHERE slug = 'mac-app-use' AND strpos(content, 'Shows which apps students use on their Macs, when, and for how long.') = 1;
UPDATE kb_articles SET content_version = '0.69.0', updated_at = NOW(),
  content = replace(replace(content, '(see **Mac App Use**)', '(see **App Use**)'), '**Mac App Use**', '**App Use**')
WHERE slug <> 'mac-app-use' AND strpos(content, '**Mac App Use**') > 0;

UPDATE kb_articles SET content_version = '0.69.0', updated_at = NOW(), content = replace(content,
  '**Mac App** and **Cross-System Sync** have their own articles.', '**Mac App**, **Windows & Linux App** and **Cross-System Sync** have their own articles.')
WHERE slug = 'device-fleet' AND strpos(content, '**Mac App** and **Cross-System Sync** have their own articles.') > 0;

UPDATE kb_articles SET content_version = '0.69.0', updated_at = NOW(), content = replace(replace(content,
  $kb$There, a lock covers the whole Mac.
$kb$, $kb$There, a lock covers the whole Mac.
- **Windows and Linux computers with the ClassGuard app.** There, a lock covers the whole computer.
$kb$),
  '- **In the Mac app,** codes still work, as long as the Mac has reached your server since it was last started. Only the Mac itself unlocks then',
  '- **In the ClassGuard app for Mac, Windows and Linux,** codes still work, as long as the computer has reached your server since it was last started. Only that computer itself unlocks then')
WHERE slug = 'staff-override-codes' AND strpos(content, 'Windows and Linux computers with the ClassGuard app') = 0;

UPDATE kb_articles SET content_version = '0.69.0', updated_at = NOW(), content = replace(content,
  $kb$- **PCs and personal computers:** while Chrome is running with the student's school account.$kb$,
  $kb$- **Windows and Linux computers:** the whole computer with the ClassGuard app, or while Chrome is running with the student's school account without it.
- **Personal computers:** while Chrome is running with the student's school account.$kb$)
WHERE slug = 'screen-time';

UPDATE kb_articles SET content_version = '0.69.0', updated_at = NOW(), content =
  replace(replace(replace(replace(content,
    'Mac apps are blocked for the class, not by a filter for some students.', 'Apps are blocked for the class, not by a filter for some students.'),
    '- **Block Apps** closes apps on Macs.', '- **Block Apps** closes apps on computers with the ClassGuard app.'),
    'allows blocked Mac apps again', 'allows blocked apps again'),
    'These never apply to Macs assigned to staff',
    $kb$All of this works the same on Windows and Linux computers with the ClassGuard app, and no permission has to be turned on there. It applies only while a student is signed in.

These never apply to Macs assigned to staff$kb$)
WHERE slug = 'my-classes' AND strpos(content, '- **Block Apps** closes apps on Macs.') > 0;

UPDATE kb_articles SET content_version = '0.69.0', updated_at = NOW(), content = replace(replace(content,
  $kb$for Chromebooks and MacBooks together.$kb$, $kb$for Chromebooks, Macs, Windows and Linux computers together.$kb$),
  $kb$- **Block Mac apps.** They close on MacBooks with the ClassGuard app,$kb$,
  $kb$- **Block apps.** They close on Macs, Windows and Linux computers with the ClassGuard app,$kb$)
WHERE slug = 'my-filters' AND strpos(content, '- **Block Mac apps.** They close on MacBooks with the ClassGuard app,') > 0;
