# Changelog

All notable changes to ClassHawk (ClassGuard before 0.93.0) will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/)
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

Version numbers follow `MAJOR.MINOR.PATCH`:
- **MAJOR** — breaking changes or full milestone releases
- **MINOR** — new features or significant additions
- **PATCH** — bug fixes, minor improvements, documentation updates

---

## [0.101.0] - 2027-01-02

Policies for staff also work on **Macs, in every app**, with the ClassHawk Mac app.

### Added

- A policy for staff now also filters Safari, Firefox and every other app on a Mac assigned to that staff member. It uses **Filter Websites in Every App** under **Device Fleet > Mac App**, the same switch and profile as for students. No new version of the app is needed.
- Sites someone opened for a staff member are open in every app on their Mac too.
- When a site is blocked in a browser other than Chrome, a short message says so, and that they can ask for it in Chrome.
- As in Chrome, nothing is locked, and what is blocked is only counted per day, without names or sites.

### Upgrade notes

- One migration (443): help articles.
- A staff Mac is only filtered when its person has a policy for staff, the Mac is assigned to them in your device management or inventory, and it has the app and its profile with the website filter. If all of that is already true, filtering starts right after the update. Tell staff before you set it up.
- Administrators of a staff Mac are filtered too.
- If you keep the location of Macs all the time, staff Macs with the app are included, as before.
- Not tried yet on a real staff Mac.

## [0.100.0] - 2027-01-02

**Policies for staff**: a policy now applies to students or to staff. One for staff filters Chrome on the school's computers, such as when a staff member takes one home.

### Added

- **Applies To** in every policy: **Students** or **Staff**. Every policy you have stays one for students. Assign a policy for staff to the OU your staff are in, everywhere or only off campus. A policy for students never reaches staff, even from an OU above, and the other way around.
- With **Policy Inheritance** on, staff with a policy also get what the District policy blocks. The **Policy Map** and the policy itself show which level each block comes from, and the **Inheritance** preview shows what would change for staff.
- It only works on the school's own computers. Managed Chromebooks are recognized. For Macs and Windows PCs, **Integrations > Google Workspace > Chrome Extension > Staff Computers** has a file to send with your device management. Other computers are skipped.
- It never locks anything: no lock screens, Penalty Box, lessons, tests or Live View for staff.
- Blocked pages are only counted per day, without names or sites.
- Staff can ask for a blocked site from the block page. The request is under **Unblock Requests > Staff**. Someone with permission opens the site for that person for an hour, four hours, the rest of the day or 7 days, and can close it sooner. Emails about new requests don't say who asked or for which site.
- Permission **Staff Unblock Requests** (View, Edit). Nobody gets it with the update, not even the built-in Admin role, because it shows which staff member asked for which site. Superadmins have it, as always. Policies for staff use the **Policies** permission.

### Changed

- Chrome extension 0.0.55 no longer sends the pages that staff open, and no longer sends the address and title of the open page with its regular sign of life, for anyone. ClassHawk didn't use those.

### Upgrade notes

- Two migrations (441 and 442): who a policy applies to, requests from staff, and a help article.
- Nothing is filtered for staff in Chrome until you assign a policy for staff. Tell them before you do. The extension has to be installed for their accounts in Google Admin.
- Before you turn on Policy Inheritance, look in the District policy for blocks meant only for students. Staff with a policy get those too.
- Not tried yet on a real Chromebook, Mac or Windows PC.
- It works in Chrome only. No setting here replaces advice from your school's attorney.

## [0.99.1] - 2027-01-02

What the Chrome extension sees is **only saved for students**, also when the extension is installed for staff.

### Changed

- Pages, screenshots, Live View pictures and screen time from Chrome are saved or shown only for student accounts. Staff, teachers and administrators are left out, at school and away.
- Chrome no longer looks for flagged words on the pages staff open, so those pages can't cause a safety alert.
- Nothing changes for students. AI chats of staff still follow their own switch, which is off unless you turned it on. Website lookups on the school network are still logged for every device.

### Upgrade notes

- One migration (440), for the help article.
- The update deletes nothing that was saved earlier. Older history and screenshots go when the times you chose for them are over.

## [0.99.0] - 2027-01-02

**Web Activity** shows the sites, searches and videos that most students used, for one school or for all of them.

### Added

- **Policies & Safety > Web Activity**: the top 100 sites, searches and videos for the last 7 or 30 days or dates you choose, with how many students used each, how often, and how often it was blocked. Sort by students or by how often.
- **PDF** with the top 25 of each list, and a **Spreadsheet** with all of them.
- Nothing that fewer than 5 different students used is named, on the page or in the files, so a line never points to one student. The page says how many were left out. A school where fewer than 5 students used Chrome shows no numbers.
- Permission **Web Activity**. It works in roles limited to some schools or Google OUs, which then only count their own students. The built-in Admin role gets it with the update. Extra roles don't.

### Fixed

- Picking a student in a WingBeat lesson could mark two students at once, so one of them was skipped in that round.

## [0.98.0] - 2027-01-02

You can now choose **how long browsing history is kept**, from 90 days to forever, and see how much disk space that takes.

### Added

- **Settings > Screen Time & Retention > Browsing History**: one time for the pages opened in Chrome and the website lookups. The page shows the space used now, an estimate for each choice from your own busiest days, the room left on each server, and a warning when a choice may not fit.
- The change is recorded in the Change Log.
- Zabbix: size of the browsing history, how many days it is kept, and a warning when old history wasn't deleted.

### Changed

- The database no longer deletes history by itself after 90 days. ClassHawk does it each night, with the time you chose. If someone changed the time with commands on the server, that time is kept, rounded up to the next choice.
- The hourly totals of website lookups, which were kept forever, are now deleted together with the history they came from.
- The list of past lessons and the server numbers stay quick with years of history.

### Upgrade notes

- Two migrations (430 and 431). History is still kept for 90 days until you choose another time, and nothing is deleted in the first 7 days after the update.
- The monthly filtering reports for E-Rate are still kept for 10 years.
- Going back to a version before this one brings back the fixed 90 days.
- Import the Zabbix template again to get the new items.

## [0.97.1] - 2027-01-02

The code on GitHub has a new address: [manderson20/classhawk](https://github.com/manderson20/classhawk).

### Changed

- Links to the wiki, the releases and the code go to the new address, in the app, the guides and the wiki. GitHub forwards the old links.
- Servers look for updates at the new address first, and then at the old one.

### Upgrade notes

- Nothing to do. The folder on the server stays `/opt/classguard`.
- A **GitHub Token** under **System > System Updates** keeps working.

## [0.97.0] - 2027-01-02

**Self-harm detection** can now be turned on: it checks what students type and search for, tells the people you chose, and keeps asking until someone responds. It is **off** until an administrator accepts the notice.

It will miss some students who are at risk, and it will flag some who are not. No alert does not mean a student is safe.

### Added

- **Safety Alerts > Self-Harm Detection**: turn it on or off, see each kind of match with how often staff marked it Not a Concern, and turn a kind off. Before it turns on, an administrator reads and accepts a notice about what it can't do and who is responsible. ClassHawk keeps the name, the time and the exact words, and asks again when the words change.
- **Nobody has responded** emails for an urgent match: 30 and 60 minutes after the alert, then every hour during school and each morning, until someone starts on it. Matches that only need a review get one reminder each morning.
- **History** on each urgent alert: every email and whether the mail server accepted it, who opened the alert, who started, and what they decided and wrote. It can't be edited.
- A **message to the student** with the 988 Lifeline, in your own words. It is off until you turn it on. Ask your counselors first.
- A reminder on the Safety Alerts page that ClassHawk can miss things.
- Permission **Self-Harm Detection**. Super admins have it. Add it to other roles yourself.
- Zabbix: urgent self-harm alerts nobody started on for an hour (with an alarm), and whether detection is on.
- Help article **Self-Harm Detection**.

### Changed

- The red banner about possible self-harm stays until someone starts on the alert. **Hide Here** hides it only for you. The banner for other urgent alerts has clearer words.
- **Dismiss (False Positive)** is now **Not a Concern**.

### Upgrade notes

- Two migrations (412 and 413). Nothing changes until you turn detection on.
- Chrome extension 0.0.54 shows the message to students.
- Import the Zabbix template again to get the new items.

## [0.96.0] - 2027-01-02

Safety alerts now go out even when there is **no screenshot**, and the groundwork for better self-harm detection is in place, switched off.

### Fixed

- An urgent safety alert reached staff only together with its screenshot. Now the alert, its email and its banner also go out when Chrome can't take or send the picture, or when the server can't save it. If the server can't be reached, Chrome (extension 0.0.53) keeps the alert and tries again every 30 seconds.
- A flagged page that was behind another tab got a picture of the tab in front. It now has no picture instead of the wrong one.

### Added

- Groundwork for checking what students type and search for, with three levels: Urgent, Needs Review and Background. It is off, and nothing can turn it on yet. The next version adds the switch.
- AI chats use the same self-harm rules. They recognize more ways of saying it, and some signs now ask for a review.

### Upgrade notes

- Three migrations (410, 411 and 424). Nothing to set up.
- The screenshots backup also keeps alerts without a picture.

## [0.95.0] - 2027-01-02

Save one student's **browsing history** as a file, for investigations and records requests.

### Added

- **Export History**, under **More Actions** on a student's page. Choose the days, see how many pages there are, and download a PDF to hand over or a spreadsheet to sort and search. It lists every page with its date, time, title and full address, whether it was opened or blocked, and why.
- The window and the PDF say when ClassHawk has no history from before a certain day, so nobody takes missing days for days without browsing.
- Every export is recorded in the **Device View Audit**: who made it, when, about which student, and for which days. Without that record, no file is made.
- Permission **Export Student History**. Super admins have it. Add it to other roles yourself. In a role limited to some schools, it only works for the students of those schools.

### Fixed

- **Browser History** no longer lists a page a second time when a student closes it. This counts from the update on. In exports, older lines where ClassHawk can't tell say "Opened or closed".

### Upgrade notes

- Two migrations (420 and 421).

## [0.94.0] - 2027-01-02

A new page moves your ClassHawk to another **web address** without cutting anyone off.

### Added

- **High Availability > Site Address** leads you through it: the DNS record, one free certificate for both names, Google sign-in, the switch, and what to change outside ClassHawk. Both addresses work side by side on every server, and you can go back until you remove the old one.
- Before the switch, ClassHawk checks that the new name leads to the same server with a trusted certificate. If the current name is in ClassHawk's own DNS, one click adds the new one there.
- **Devices and People** counts who uses which address, and lists the devices that still use the old one.
- Chrome (extension 0.0.52) moves to the new address by itself. If it can't reach that address, it stays on the old one.
- It finds DHCP options and DNS records in which someone typed the old address, and says what changes for Wi-Fi. NAS clients, their secrets and the UniFi profile stay the same.
- Staff who still open the old address see a bar with the new one.
- Permission **Site Address**, to view or edit. Super admins have it. Add it to other roles yourself.

### Changed

- **TLS Certificate:** the domain can't be typed over while a certificate is in use, because every device would lose its connection. Use Site Address.
- When you add the DNS record for a certificate by hand and it isn't there yet, you hear so within seconds instead of after minutes.
- During a change, lessons, the Wi-Fi profile, the Mac website filter and the blocking rules accept both addresses.

### Upgrade notes

- Two migrations (400 and 401). Nothing changes until you start a change of address.
- Macs move when you replace the profile in your MDM, and Windows and Linux computers when you run the new installer. The apps themselves are not new.

## [0.93.0] - 2027-01-02

ClassGuard is now **ClassHawk**, and ClassPulse is now **WingBeat**.

### Changed

- The new names and the new logo are on every page, the sign-in page, the side menu, the block pages, emails, reports, downloads and help articles, and in the Chrome extension (0.0.51). The Mac, Windows and Linux apps got them in 0.92.0.
- The lock screen in Chrome and its pop-up show the new logo made for dark backgrounds.
- **Network Access > UniFi Setup** calls its RADIUS profile **ClassHawk**. It still finds a profile named ClassGuard, and **Update** renames it. Networks that use it keep working.
- The wiki, the guides and the titles of new GitHub releases have the new names.

### Upgrade notes

- One migration (390). It changes the names in help articles, also in those a school wrote itself.
- Nothing to set up again. Web addresses, sign-ins, server folders, the database, the Chrome extension's ID and the Mac app's IDs stay the same, so some of them still say classguard or classpulse.
- Emails now start with **[ClassHawk]**. If you have a mail rule for **[ClassGuard]**, change it.
- Zabbix keeps its old names for now. They change in a later version, with a new template to import.
- The GitHub repository gets its new address, manderson20/classhawk, after this version. From this version on, servers look for updates under both addresses, so update every server to it first.

## [0.92.0] - 2027-01-02

During a lockdown test, Macs and Windows and Linux computers close every app except Google Chrome.

### Added

- When a lockdown test starts, the student's computer says that other apps close in 10 seconds, so they can save their work. Then the apps are asked to close. An app that is still asking about unsaved work is hidden or covered, not closed by force. An app opened during the test closes right away.
- **Lockdown Tests > Apps That May Stay Open**: apps that students may use during a test, such as a calculator.
- **Start Lockdown Test** reminds the teacher that other apps close.

### Changed

- ClassGuard is becoming **ClassHawk**. The Mac, Windows and Linux apps have the new name and logo: the app's name and icon, the lock and setup screens, messages, the menu bar or tray, and the names of the downloads and the Mac profile. Installed apps update as before. Folders, services and IDs keep their old names. The website filter for Macs is version 1.1, only for its name.
- On Linux, ClassGuard now also finds the apps whose windows don't say which program they belong to. Before, blocking those apps didn't work.
- The Mac app's setup screen says **Website Filter** in Title Case.

### Upgrade notes

- Two migrations (380 and 381). The second one updates the help article **Lockdown Tests**.
- This comes with Mac app 0.6.0 and Windows and Linux app 0.2.0. Computers update by themselves. Until then, a test closes other browsers only, as before.
- One new permission, **Apps During Lockdown Tests**, which district administrators have. Add it to other roles that should change the list.
- Nothing changes for staff, for administrators of a computer, on a computer without Google Chrome, or while Safe Exam Browser runs. Screen readers and other accessibility tools stay open.
- Chromebooks don't need this: the lockdown test there is in the Chrome extension.

## [0.91.0] - 2027-01-02

Every page fits an iPhone and an iPad, upright and sideways.

### Changed

- On a phone, about 50 more tables show each row as a small list instead of scrolling sideways, each with the column's name in front.
- On an iPad, a wide table still scrolls sideways, and the buttons at the end of each row stay in view.
- Small buttons and links are bigger under a finger. With a mouse they look as before.
- Dates with a time use the whole width of a phone.
- In a live ClassPulse lesson on a phone, a list next to **Prev** and **Next** jumps to any slide.
- The page for a blocked website has bigger fields and buttons on phones and iPads, and Safari no longer zooms in on them.
- A computer shows every page as before.

### Fixed

- The wallboard, account type rules, backup files, report dates and the list of one subnet's addresses were wider than a phone's screen.
- The windows for a new class, adding students, adding a user and network details couldn't scroll on a small screen.
- The list at the top of the menu could show white text on a light background in Safari on an iPad.
- A student who opened ClassGuard's home page was sent back and forth without end. Now My Lesson opens.

### Internal

- The full server check on GitHub also opens every page in Safari's engine at the sizes of an iPhone and an iPad, upright and sideways. It fails when something doesn't fit.

## [0.90.0] - 2027-01-02

Help opens in a panel over the page, so you never lose your place.

### Changed

- **Every Help link** opens a panel on the right instead of leaving the page: the Help button, **Instructions** and **Learn More** links, and **Help Center** in the menu. The page under it keeps its place and everything typed on it.
- **Close it** with the X, by clicking or tapping beside it, with Escape, or with the browser's or phone's Back button. Back closes it at once, even after reading several guides.
- **All Guides** in the panel lists and searches every guide. **Open Full Page** goes to the Help Center, where guides are edited.
- Links in a guide to other websites open in a new tab.

## [0.89.0] - 2027-01-02

Questions written inside Google Slides.

### Added

- **Google Slides Panel**: teachers add questions beside their slides, without leaving Google Slides. **Open in ClassGuard** makes the lesson, or updates the one they have.
- An update from Google Slides brings changed questions too. Questions written in ClassGuard are never replaced.
- **Policies & Safety** > **ClassPulse** has the files and pictures for setting the panel up in Google. The help article **ClassGuard Panel in Google Slides** has every step.

### Upgrade notes

- The panel needs a one-time setup in Google Cloud and Google Admin by a super administrator. Everything else works without it.

## [0.88.0] - 2027-01-02

Ready-Made Slides, and a new start page for ClassPulse.

### Added

- **Ready-Made Slides**: 34 slides for the beginning, middle and end of a lesson, also by subject. Check several and add them at once, then change any word.
- **Save as a Ready-Made Slide** shares one of your own slides with all staff.
- **Use a PDF**: each page becomes a slide.
- **Ask One Question** during class, without making a lesson first.
- A website on a slide, which opens in a new tab, and a sound.
- Search old sessions by lesson or class, and **Archive** the ones you're done with.

### Changed

- The ClassPulse start page begins with four ways to make a lesson. The published lessons and the numbers that were there are in the **Lesson Library**.

### Upgrade notes

- One migration (369), which also updates the help article.
- New permissions **Share Ready-Made Slides**, which the built-in teacher role gets, and **Remove Shared Ready-Made Slides**. Adding them to a lesson only needs **ClassPulse lessons**.

## [0.87.0] - 2027-01-02

A gradebook for ClassPulse, sections side by side, and slides to look back at.

### Added

- **Gradebook** under ClassPulse: every student and lesson of a class, by date or lesson. A lesson opens with every student and question, each right, partly right, wrong, not graded yet or not answered, with its own icon.
- **Grade Answers**: score drawings and written answers, change any score, leave a question out for a student, and write the student a note. **Hide Names** helps to grade fairly.
- **Compare Sections**: one lesson in all your classes side by side, with the questions most students missed first.
- **Export** to a spreadsheet file, or to a Google Sheet in the teacher's own Google Drive.
- **Settings** of a question: several right answers, partial credit, extra credit, required, capital letters matter, show your work, and a rubric.
- **Your Sections** at the top of a lesson: which classes had it, when, and how it went.
- **Share Slides as Notes**: students look back at the slides you choose, without the questions, and can save them as a PDF. Absent students get them too.

### Changed

- A class that had a lesson keeps its questions, right answers and scores when the lesson is changed or a question is removed later. Before, removing a question also deleted its answers.
- Answers are kept for 400 days to start with, together with the scores. It was 90. A server still on 90 changes to 400 with this update. Set it in ClassPulse Admin.

### Upgrade notes

- One migration (368), which also updates the help article.
- New permission **Gradebook**, to see or to change. The built-in teacher role gets both. Teachers only see their own classes.
- **Google Sheets need one more permission in Google Admin**, `https://www.googleapis.com/auth/drive.file`. It only reaches files that ClassGuard makes. In ClassGuard, open **Integrations > Google Workspace > Service Account** and click **Copy All**. In Google Admin, open **Security > Access and data control > API controls > Manage Domain Wide Delegation**, edit the entry of ClassGuard, and paste the whole list again. Without it, everything else works, and the spreadsheet file too.

## [0.86.0] - 2027-01-02

Questions inside a video: it stops where the teacher wants to ask something.

### Added

- **Video** as a slide in ClassPulse: a YouTube link, or an MP4 or WebM file you upload. Play it, pause it, and click **Add Question** for each place where it should stop.
- **Together**: the video plays on the class screen and stops by itself. Students answer on their own devices, and the teacher clicks **Continue Video**, **Play Last Part Again**, **Show the Right Answer** or **Skip This Question**.
- **Own pace**: each student watches on their own device. Someone who plays on without an answer is warned and gets 0 for that question. They can go back and answer it until the lesson ends.
- **Options for This Video**: watch the last part again, and when to show the right answer. For videos you upload, also how often a part can be watched again, **Answer Needed to Go On** and **No Skipping Ahead**. YouTube doesn't allow those three.
- **Tries**, **Points Off for Each Extra Try** and **Lowest Score** for every question with a right answer, also outside videos. Without a number of tries, everything works as before.
- Results show how many tries a student needed, their points, and who skipped a question in a video.
- **Allow Vimeo** in ClassPulse Admin, off to start with. Vimeo's terms say that people under 18 may use it only through a parent's or guardian's account. While it's off, a lesson with a Vimeo video tells the teacher so.
- **Largest Video File** in ClassPulse Admin: 300 MB to start with, and 0 turns uploading off.
- **Slide pictures and uploaded videos are copied to every server**, within a minute or two, so lessons keep working after another server takes over. A server that joins later gets them too. **Backup & Restore** shows how many each one has.
- **Slide pictures are in the backups**, in the same file as the screenshots. **Include Lesson Videos** adds uploaded videos, which can be large, and the page shows how much room they take. It's off to start with.

### Upgrade notes

- One migration (367), which also updates the help article.
- The Chrome extension is 0.0.50. During a video lesson, it lets through that one video when your filter would block it only because of the class.
- No new permissions: **ClassPulse lessons** covers the videos, and **ClassPulse Settings** the two settings. The Zabbix template has new names for two items and their warnings, which now count lesson files too. Import it again to see them.
- Uploaded videos take room on every server. A slide picture or video that no lesson uses any more is deleted after a day.

## [0.85.0] - 2027-01-02

More ways to run a ClassPulse lesson: a timer, the right answer, a quick check, and students at their own pace.

### Added

- **Timer** for a question. It shows on the class screen and on students' own screens. When it ends, what students have so far is handed in, and answers close. **Close Answers** does it right away.
- **Show the Right Answer** closes the question, and shows what is right on the class screen and to students.
- **Quick Check**: students tap **Got It**, **Not Sure** or **Lost** at any moment. Only the teacher sees it.
- **Pick a Student** picks a random name from those who are there, and nobody twice until everyone had a turn.
- **Show This Answer** puts one answer or drawing on the class screen, without the name.
- **Side by Side** and **On One Slide** for drawings and markers, on the teacher's page and the class screen.
- **Pace**: students move through the slides themselves, in class or until a date. The teacher sees which slide each student is on. A lesson with a date stays open after class, and ends by itself.
- Students find lessons that are still open at **/pulse** after they sign in, and in **My Lesson** on an iPad. Flashcards can stay open until a date too.

### Changed

- **Raise Hand** is in a bar at the bottom of the student's page, next to the quick check.
- An answer that isn't handed in yet is still there when a student comes back to the slide.

### Upgrade notes

- One migration (366), which also updates the help article.
- No new permissions: **ClassPulse lessons** covers all of this, and the Zabbix template stays the same. Quick checks are deleted after the same number of days as other ClassPulse answers.

## [0.84.0] - 2027-01-02

Young students join ClassPulse lessons on an iPad without typing.

### Added

- **My Lesson**: a page for an icon on students' iPads. A student signs in with Google or a printed card, and the class's lesson opens by itself. The child's first name is large at the top of it.
- A student's own iPad stays signed in all school year. A shared iPad signs out when the lesson ends, or after 10 minutes without a touch.
- **Student Cards** in a class prints a card for each student, eight on a page. The student holds it up to the camera. A card only opens ClassPulse lessons.
- A card stays the same until the end of the school year, on a day you choose. **Replace Card** makes a new one at any time: the old one stops right away, and iPads that are signed in with it are signed out.
- **Policies & Safety > Student Cards**: every sign-in on an iPad, every try with an old or replaced card, and a download of the list. Entries are kept for a year.
- Zabbix: counts of sign-ins with cards and of tries with old cards, and a warning above 20 such tries in an hour. Change that with `{$CLASSGUARD.OLD.CARDS}`.

### Upgrade notes

- One migration (365), which also adds a help article, **Student Cards and iPads**, with the steps for the icon.
- Two new permissions. **Student cards of their classes** is on for teachers. **Student Cards** covers every student, the school year and the list of sign-ins.
- Import the Zabbix template again to get the new counts.
- If you run your own nginx from `infrastructure/nginx/classguard.conf`, its `Permissions-Policy` line has to allow the camera: `camera=(self)`.

## [0.83.0] - 2027-01-02

Flashcards in ClassPulse: make a set, practice it with your class, and see who knows which card.

### Added

- **New Flashcards** in the Lesson Library. A set is in the same library as your lessons, and you start it, practice it, share it and copy it the same way. It opens by itself in a class too.
- **Paste a List** makes a card from each line, from two columns in a Google Sheet or a list such as **Rain: water that falls**.
- Students turn the cards over and mark **I Know It** or **Still Learning**. Cards they miss come back until they know them.
- **Write Examples**: students write or draw an example for a card. You choose which ones the class sees on the back of it, without names.
- **Students Who Know It** for each card, while the class practices, in the results, and in the set the next time.
- **Make a Quiz** turns a set into a lesson with a multiple choice question for each card. The wrong choices come from the other cards.
- A speaker button reads a card aloud, in the language you choose for terms and for meanings. It only uses voices that are on the device, so nothing is sent anywhere, and it is hidden when the device has no voice for the language.

### Upgrade notes

- One migration (364), which also adds flashcards to the help article.
- No new permissions: **ClassPulse lessons** covers flashcards, and the Zabbix template stays the same. What students marked and wrote is deleted after the same number of days as other ClassPulse answers.

## [0.82.0] - 2027-01-02

A ClassPulse lesson can follow its Google Slides presentation after you change it.

### Added

- **Update from Google Slides** under **Add Slide** in the lesson builder. Every slide gets its new picture and keeps its questions, and new slides come in at the same place as in the presentation. Slides you deleted in Google Slides stay in the lesson, and ClassGuard names them so that you can delete them.

### Changed

- Imported slides no longer get a title such as **Slide 3**, which was also on the class screen.

### Fixed

- After you changed the picture of a slide, browsers could show the old one for a day.

### Upgrade notes

- One migration (363), which also updates the help article. Lessons you imported before can be updated too, as long as the presentation still has as many slides as the lesson.
- It uses the same access to Google Slides as importing does, so nothing changes in Google Admin. No new permissions, and the Zabbix template stays the same.

## [0.81.0] - 2027-01-02

ClassPulse lessons are interactive slideshows now: students draw, drag and answer on the slide, and a lesson opens by itself on your class's devices.

### Added

- New ways to answer, on any slide: **Draw** on it, **Drag** markers onto it, type a **Number**, or vote in a **Poll**.
- Right answers and points for a question. A number can have a margin, and a short answer can have several spellings that count.
- Start a lesson from **ClassPulse** on the live class page, and it opens on every student's device without a code. It opens when your filter allows only a few websites too, and for students who arrive late. Students in the Penalty Box or in a lockdown test don't get it.
- At **Start**, choose what students can use: **Lesson Only** locks everything else in Chrome, **Lesson and These Websites** also opens the ones you pick, such as a textbook or Google Docs, and **Open as a Tab** leaves other tabs open. Change it any time during the lesson. It's remembered for the next one, counts for students who arrive late, and ends with the lesson.
- See who is on another tab or not in the lesson, and bring a student back with one click.
- **Practice** in the lesson builder and library: your page and a student's page side by side, with a few made-up students who answer. Nothing is saved, and no student's device opens anything. It warns you about websites on your slides that are blocked for your students.
- Each class has a **ClassPulse** tab with its lessons and results. Co-teachers see and teach them too.
- **Show on the Class Screen** puts the drawings on the class screen, without names. Until then only the teacher sees them.
- **Write on the Slide** while you teach, with a mouse, a finger or an Apple Pencil. Students and the class screen see every line right away.
- ClassPulse works on an iPad for teachers and students, at every size, both ways up and with two apps side by side. A hand that rests on the screen doesn't draw once the Pencil is used.
- A page to type a code, **/pulse** on your ClassGuard address, for lessons without a class. In a class the code only shows after **Let Someone Else Join**, for an iPad or a device without ClassGuard.

### Changed

- The lesson builder shows your slides in a row with the one you work on beside it, and saves by itself. **Add Slide** also brings in Google Slides.
- There is one kind of slide. **Content**, **Question** and **Exit Ticket** slides are all just slides now, and existing lessons keep working.
- Students click **Hand In**, and can change their answer while the slide is open.
- **Practice** takes the place of **Preview**.
- Starting a lesson for a class that isn't in session starts the class too.
- In a lesson where students may use other tabs, only websites that count as off task in the class lower the Pulse Score and show under **Off-Task**.
- A lesson that was started in a class ends with the class, and one class has one lesson at a time.
- Duplicating a lesson copies its pictures too.

### Fixed

- A student's or teacher's page that lost its connection, such as an iPad that went to sleep, gets new slides right away again.
- Leaving the title or text of a slide empty didn't save.
- A short answer with more than the allowed length, or an answer of the wrong kind, is refused by the server too.
- Locking students to a lesson leaves out the ones in a lockdown test, in the Penalty Box, in another class or already locked by another teacher. The lock covered what they were doing before. Unlocking no longer ends a lock that another teacher set.
- A Chromebook that was off or asleep when students were locked to a lesson is locked when it's back.
- A student you unlocked during a locked lesson, or with an override code, stays unlocked after their device reconnects or the page reloads. Locking the lesson again locks them too.
- The deployment guide had two versions of the Chrome extension steps. It now points to the **Chromebook Setup** guide.

### Upgrade notes

- Three migrations (360 to 362), which also update the help article. Chrome extension 0.0.49.
- **Drawing** under **Policies & Safety > ClassPulse** is on after the update. Turn it off there if your school doesn't want it.
- No new permissions: **ClassPulse lessons** covers all of this, and the Zabbix template stays the same.

---

## [0.80.4] - 2027-01-02

Lockdown tests work with more kinds of tests, and the same way on Chromebooks, Macs, Windows and Linux.

### Changed

- A lockdown test fills the screen, and comes back in front when something else covers it.
- On Macs, Windows and Linux computers with the ClassGuard app, browsers other than Chrome close during a lockdown test.
- Each escape attempt counts once. What happens while a device is offline is counted when it's back.

### Fixed

- Short Google Forms links (`forms.gle`) and other links that lead to the test now open.
- Pictures in questions, and tests on websites other than Google Forms, now load.
- A form that asks the student to sign in to Google shows the sign-in page.
- The test comes back after Chrome is closed and opened again.
- The window goes back to how it was when the test ends.

### Upgrade notes

- One migration (358), which updates the **Lockdown Tests** help article.
- Chromebooks and computers need version 0.0.48 of the Chrome extension, which Chrome installs by itself within a few hours.

---

## [0.80.3] - 2027-01-02

The website stays quick when very many requests arrive at once.

### Changed

- The website's server keeps its connections to the API open and uses them again, instead of making a new one for each request.
- One address can open 10,000 live connections at once, and 100 more each second. That leaves room for a whole school behind one public address.
- The website's request log takes at most 250 MB on the disk.

---

## [0.80.2] - 2027-01-01

Administrators of one school can also use Classes, the Dashboard, Reports, Chat Audit and App Use.

### Added

- These pages work for a role that is limited to some schools or Google OUs, and only show those people: **Classes** and the live class, **Dashboard**, **Reports**, **Chat Audit** and **App Use**.
- With **Classroom Tools for Any Class**, a limited administrator can act in every class of their schools: start and end a class, lock screens, chat, lockdown tests and the rest. Creating classes and changing who is in them stays with the whole district.
- The **DNS Filtering Report** can be made for one school. Its first page says which one.

### Changed

- After signing in, an administrator of one school starts on **Classes**, like other administrators.
- The links on the **Dashboard** only show for pages someone may open.

### Fixed

- The **All Schools** menu on **Users** listed every school for an administrator of one school. It now has only theirs.
- **Edit Roles** said for a moment that there were no extra roles while it was still loading them.
- Opening a page about someone who can't be found says so right away, instead of after a few seconds of loading.

### Upgrade notes

- Roles that are limited already reach these pages after the update, if the role has their permissions. Check what the role allows under **Roles & Permissions**.
- One migration (357), which updates help articles. No new permissions, and the Zabbix template stays the same.

## [0.80.1] - 2027-01-01

See how staff use ClassGuard, and who changed what.

### Added

- **ClassGuard Usage**, under **Overview**, replaces **Staff Analytics**. Choose 7 days, 30 days or the school year, and a building. Everything can be exported.
  - **Overview**: how many staff used ClassGuard, each week and in each building, and how much each feature and page is used.
  - **Teachers**: when everyone last used ClassGuard and for what, and who hasn't used it yet.
  - **Changes**: who changed which setting, policy, person or device, and when.
- ClassGuard now records every change staff make outside their classroom. It keeps what was changed and which fields were sent, never what was typed in them.
- A permission for **Changes**. **ClassGuard Usage** also works for a role limited to some schools, which only sees the staff of those schools.
- The Zabbix template has totals of how staff use ClassGuard, and a **Use by Staff** page. They are counts only, without names, and raise no alarms.

### Changed

- **Last Used** counts any use of ClassGuard. **Last Login** on the old page only knew sign-ins in the Chrome extension.
- Classes that the bell schedule starts by itself no longer count as started by the teacher.

### Upgrade notes

- Roles that could open **Staff Analytics** open **ClassGuard Usage**. Only super admins see **Changes** until you add its permission to a role.
- Features count back to before this update. Pages, and most changes, are recorded from this update on.
- Import the Zabbix template again to get the new totals.
- Two migrations (355 and 356). The new table with page counts isn't part of the backup, like other activity.

## [0.80.0] - 2027-01-01

Administrators can be limited to the schools or Google OUs you choose for them.

### Added

- **Covers**, under **Users > Edit Roles**: choose the whole district, or only some schools and Google OUs, for the Admin role and for each extra role. Only super admins can change it, and every change is recorded.
- Someone with a limited role sees and changes only the people in those places: **Penalty Box**, **Unblock Requests**, **Screenshots**, **Filter Bypass Alerts**, **AI Chats**, **Browser History**, **Screen Time**, **Users** and student pages. Menu counts, notices, searches and downloads follow the same places, and the name of the school is at the top of the page.
- **Users** has a **Covers** column for super admins, and a user's page has **Edit Roles** under **More Actions**.
- When a school or OU that a role covers no longer exists, super admins see a line at the top of ClassGuard. The role then covers fewer people, never everyone.
- Emails about **Unblock Requests** can go to the people of the student's or class's own school, like those about Penalty Box requests: **Safety Alerts** > **Alerting** > **By School**. The addresses under **Email Alerts** get the others.
- A pin on **Roles & Permissions** shows which permissions work for a limited role.

### Changed

- **Safety Alerts** also points out people who get a school's alert emails but whose role doesn't cover that school.
- When someone's roles change, the live notices on their open pages follow right away.

### Upgrade notes

- Nothing changes for anyone until you limit a role.
- A limited role doesn't open the pages that aren't on the list above, such as **Policies**, **Classes**, **Reports** and **DNS & Network**. More pages follow in a later version.
- **Email Alerts** keeps getting every unblock request until you choose people for a school.
- Three migrations (350 to 352). Two new tables, which are part of the backup. No new permissions, and the Zabbix template stays the same.

## [0.79.2] - 2027-01-01

The System pages have shorter text and consistent names, and their steps are in the help articles.

### Changed

- Titles, buttons, labels and columns on the System pages use Title Case, like the rest of ClassGuard: backup, bell schedules, High Availability, integrations, lost devices, reports, roles, roster sync, security scan, settings, system health, updates, VPN and the wall display. Long explanations became one line with a link to the instructions. Warnings stay on the page.
- **NTP** is now called **Time Server (NTP)**, and **IPAM Import** under **Integrations** is **phpIPAM Import**. Their addresses stay the same.
- The names of permissions use Title Case too. What each one allows hasn't changed.
- The articles about integrations, settings, the time server, VPN, High Availability, Lost Mode, updates and the security scan have the steps that used to be on the pages.

### Fixed

- The command on the **Settings** page for changing how long DNS logs are kept didn't exist in the database. The article has one that works.

### Upgrade notes

- One migration (346), which updates help articles. No new permissions, and the Zabbix template stays the same.

---

## [0.79.1] - 2027-01-01

One guide for putting ClassGuard on Chromebooks.

### Added

- **Chromebook Setup** in the Help Center and the wiki has every step: the sign-in client, a test on one student, taking them out of another filter, installing the extension, closing ways around it, what to try, rolling out to everyone and undoing it. It hasn't been followed on a managed Chromebook yet.

### Changed

- The **Chrome Extension** page under **Integrations > Google Workspace** shows what to copy and links to the guide for the steps.
- The articles about policies, Passive Mode, integrations, Device Fleet and unprotected devices link to the guide, and so does `DEPLOYMENT.md`. Turning off guests on a Chromebook is now described where Google has it, under the device settings.

### Upgrade notes

- One migration (345), which adds the guide and updates help articles. No new permissions, and the Zabbix template stays the same.

---

## [0.79.0] - 2027-01-01

The Overview, ClassPulse and Help Center pages have the new design and work on a phone.

### Changed

- **Dashboard**, **Staff Analytics**, **Screen Time**, **ClassPulse Admin** and the **Help Center** have the same header, width and tables as the rest of ClassGuard. On the Dashboard, **Internet Health** is beside the chart, so there is no empty space left.
- The ClassPulse pages are blue like the rest of ClassGuard, for teachers and students. They were purple.
- In the **Lesson Library**, the small symbols are now named choices in a **⋯** menu, such as **Duplicate**, **Archive** and **Delete**. You only see what you may do with that lesson.
- The lesson builder shows one slide at a time on a phone, and lesson details, new slides and importing have their own windows.
- The page for teaching a live session works on a phone. The buttons to flag or hide an answer are always there, not only when you point at it.
- The Help Center on a phone shows the guide you opened. Before, you had to scroll past the whole list first.
- Ending a session and deleting a lesson, slide, question or help article ask first in ClassGuard's own window.

### Fixed

- A question you added to a slide was gone when you went to another slide and back, until you reloaded the page.
- The Pulse Score dial was turned on its side and cut off.
- Actions that fail in the lesson builder now say so. Before, nothing happened.
- A help article you edited showed its old text for a minute.
- While the Dashboard loads, **System** no longer says Degraded.

### Upgrade notes

- One migration (344), which updates a help article. No new permissions, and the Zabbix template stays the same.

---

## [0.78.0] - 2027-01-01

The Policies & Safety pages have the new design and work on a phone.

### Changed

- All pages under **Policies & Safety** have the same header, width, tabs, tables and **⋯** menus as the rest of ClassGuard. On a phone, each row of a table is a block, and every button is large enough to tap.
- **Groups** and **Filter Groups** show the list first on a phone, then the group you choose.
- **Policies** and **Blocklists** are tables, so you can compare them at a glance.
- The policy editor uses the whole page. **Applied To** has one list to choose the kind of place from. People who can only look at policies no longer see buttons that change them.
- Deleting a policy, group, filter group, blocklist or school filter, clearing the Passive Mode results and undoing an import ask first in ClassGuard's own window.
- On **Passive Mode**, the box that says it is on has the same orange as the bar at the top.
- The **Monitor** choice for a category is gone from **Content Categories** too. It never did anything. A rule that has it still shows, and can be changed or removed.

### Fixed

- The filters in **Chat Audit**, **Device View Audit** and **Impersonation Audit** asked for an internal ID. They now take a name or an email address.
- The **To** date in **Chat Audit** left out the messages of that day.
- On **Infosec IQ**, the list of high-risk staff was always empty, the second page of **Learners** repeated the first, and sorting by department or last activity did nothing.
- **Assign** on the **Blocklists** page did nothing. It now adds the blocklist to the policy.
- Adding someone to a group who isn't in ClassGuard now says so. Before, nothing happened.

### Upgrade notes

- One migration (343), which updates help articles. No new permissions, and the Zabbix template stays the same.

---

## [0.77.0] - 2027-01-01

The Device Fleet pages have the new design and work on a phone.

### Changed

- All pages under **Device Fleet** have the same header, width, tables and **⋯** menus as the rest of ClassGuard. On a phone, each row of a table is a block.
- **Mac App** and **Windows & Linux App** have three tabs each: the list of computers, **Settings** and **Install**.
- **Cross-System Sync** shows all warnings in one box, and has the tabs **Current Gaps**, **Run Report** and **History**.
- **Chromebooks** and **Apple Devices** have one row of filters. On Chromebooks, the filters show how many devices each one has.
- **Push Certificate Status** starts with the devices that still need to be enrolled again. Blocking them from Wi-Fi now asks first.
- Buttons that change something are hidden for people who can only look at Device Fleet, the Mac App or the Windows & Linux App.

### Fixed

- **Old Certificate Expires On** wasn't saved, so **Detect Stale Devices** never appeared.
- **Certificate Created On** was shown one day too early below the form.

---

## [0.76.0] - 2027-01-01

The pages you need for a quick change work well on a phone.

### Changed

- **Unblock Requests**, **Users**, a student's page, **Browser History**, **DNS Query Logs** and the update history show each row as a block on a phone, so nothing is cut off at the side. **Approve** and **Deny** are always in view.
- The live class page has large buttons on a phone, in two even columns.
- **Unblock Requests**, **Users**, **Safety Alerts**, **Browser History** and **System Updates** have the new design on a computer too: the same header, tables and **⋯** menus as **DNS & Network** and **System**.
- **Penalty Box** has the new design, on a computer and on a phone. Its **Email Alerts** window is the same as the one of **Unblock Requests**. Who gets the emails is in that window.
- On a user's page, **View Browser** is at the top, with the other actions under **More Actions**.
- Deleting a flagged keyword and turning on an account ask first in ClassGuard's own window.

### Fixed

- **Full Logs** on a student's page opened the DNS logs of everyone instead of that student.
- **Approve** and **Deny** no longer show for people who can only look at unblock requests.

### Upgrade notes

- One migration (341), which updates help articles. No new permissions, and the Zabbix template stays the same.

---

## [0.75.0] - 2027-01-01

The System pages have the new design too, and work on a phone.

### Changed

- **High Availability** is seven pages instead of one long one, with a side menu. The first page shows every server and, in one line each, whether the shared address, automatic promotion, database copies and TLS certificate are fine or still need something.
- **Integrations** has a side menu instead of ten tabs, and each page has its own address. The overview is one table with the status of every system. **Mosyle** and **Snipe-IT** show the setup form right away when they aren't connected yet.
- **Google Workspace** has the same side menu style, with a link back to all integrations.
- **Settings** has a side menu. **DNS & Retention** is now two pages: **DNS**, and **Screen Time & Retention**.
- **VPN**, **Backup & Restore** and **NTP** have tabs. **API Tokens** and the sources under **Roster Sync** are tables.
- All System pages have their title, **Help** and main button in the same place, and ask before deleting in ClassGuard's own window.
- People who can only look at High Availability no longer see buttons that wouldn't work for them.
- On a phone, buttons are big enough to tap, and the **⋯** menu of a wide table stays in view. Nothing changes on a computer.

### Fixed

- In **VPN** and **NTP**, lists could look empty while they were loading, and clicking in and out of one then deleted it.
- In **Roster Sync**, the form for a student information system lost the cursor after every letter.

---

## [0.74.4] - 2027-01-01

The DNS & Network pages use Title Case names, full names instead of abbreviations, and shorter text.

### Changed

- **IPAM** is now called **IP Address Management**, and **RADIUS / NAC** is called **Network Access (RADIUS)**, in the menu, on the pages, in the permissions and in the help articles. The addresses of the pages stay the same.
- Titles, buttons, labels and choices on the **DNS & Network** pages are written in the same style as the other pages.
- Long notes on these pages are now one line. The steps are in the help articles: setting up your router for DHCPv6, using ClassGuard with Active Directory, writing a Wi-Fi policy, and setting up switches, access points and UniFi.
- The pages say "server" and "shared address" instead of "node" and "virtual IP".
- The **IPAM Subnet Utilization** report is now called **Subnet Utilization**.

### Upgrade notes

- Nothing to do.

---

## [0.74.3] - 2027-01-01

Names on most pages are now written in Title Case, and long explanations are shorter.

### Changed

- Titles, buttons, labels and choices on the classroom, ClassPulse, overview, **Policies & Safety** and **Device Fleet** pages, sign-in, first setup and the shared notices are written in the same style, such as **Needs Attention** and **Change When It Ends**.
- Long texts on these pages are now one line. Where there is more to know, an **Instructions** link opens the help article.
- **Show to Class** in ClassPulse now says it is for the classroom display screen.
- The notices about a server taking over as the primary are in plain words.
- The help articles use the new names, and **Users** has steps for adding someone by hand, and **Device Fleet** has steps for Apple's push certificate.
- **DNS & Network** and **System** follow in later versions.

### Developer notes

- A new check (`frontend/eslint-rules/title-case.js`) stops new headings, buttons and labels that aren't in Title Case. Pages that haven't been changed yet are listed in `frontend/eslint.config.js`.

### Upgrade notes

- Nothing to do.

---

## [0.74.2] - 2027-01-01

With three or more servers, the others follow the new primary by themselves after a takeover.

### Added

- **When a standby is promoted, the other standbys copy the database from it** within about a minute. Before, they kept waiting for the old primary, and got no changes.
- **High Availability shows when a server gets no changes**, and why. If two servers both say that they are the primary, a standby follows neither.
- **Join Cluster says so when `INTERNAL_SECRET` is missing from `.env`.** Before, it kept waiting.
- **Join Cluster also works on a standby that can't go on copying**, because it has changes that the new primary never got. It makes a fresh copy, after you confirm that this replaces the data on that server.

### Fixed

- **Backup & Restore** no longer says that a restore replaces the extension key when you can still choose to keep it.

### Upgrade notes

- One migration (313), which updates the High Availability help article. No new permissions, and no change to the Zabbix template: its numbers for the database copy come from the new primary after the switch.

---

## [0.74.1] - 2027-01-01

Restoring a backup on a new server needs no Terminal any more.

### Changed

- **After a restore, the server takes over the keys from the backup by itself** and restarts once. These keep people signed in and Chromebooks connected. Before, the page showed commands with the keys in them to run in Terminal. If the server doesn't start with the keys, it goes back to its own, and the page says so.
- **Before a restore, the page says plainly when a backup doesn't have those keys**, and what that means.
- If Chromebooks already use the extension of the server you restore on, you choose which extension key stays. Normally that's the one the server has.
- A server in a cluster keeps its own keys, because the other servers use them too.

### Upgrade notes

- One migration (312), which updates the Backup & Restore help article. No new permissions: restoring is for super admins only, as before. The Zabbix template stays the same.

---

## [0.74.0] - 2027-01-01

The DNS & Network pages have a new, calmer design with the same layout on every page.

### Changed

- Every page under **DNS & Network** now starts with its title, one line about it, a **Help** link and its buttons in the same place.
- **RADIUS / NAC**, **IPAM** and **Phone System** have a side menu instead of a row of eight to ten tabs. Each page in it has its own address, so you can bookmark it or send a link.
- Tables look the same everywhere. What you can do with a row is in the **⋯** menu at its end, with deleting last and in red.
- A status is an icon with a word, so it no longer depends on color alone.
- **DNS Records** has **Add Zone** at the top, shows the first zone right away, and its buttons to edit, export or delete a zone are together under **Zone**.
- **Network Infrastructure** lists your controllers in a table, with the result of the last test or sync.
- Questions such as "Delete this subnet?" appear in ClassGuard's own window instead of the browser's. Removing a network controller or a DNS forward zone now asks first too.
- The **Passive Mode** bar is orange now, and is the first thing on every staff page while Passive Mode is on. It stays in view while you scroll and can't be closed. The bar about an internet problem is yellow, so the two don't look alike.
- These pages work on a phone: bigger buttons to tap, and wide tables scroll inside their own box while the **⋯** menu stays in view. On a computer nothing gets bigger.

### Fixed

- In **RADIUS / NAC**, the form to add a device lost the cursor after every letter.
- In **IPAM**, **Add IP** opened with a wrong address filled in.
- **Phone System** remembers how you sorted the phones.

---

## [0.73.6] - 2027-01-01

The administrators of a student's school can get an email when a teacher requests the Penalty Box.

### Added

- **Safety Alerts > Alerting > By School:** check **Penalty Box Requests** for the people who should be emailed about requests for that school's students. The school comes from the student's place in Google, as set up under **Roster Sync > Schools**.
- **Penalty Box > Email Alerts:** choose who is emailed about the other students: those without a school, and those whose school has nobody chosen.
- The email names the teacher and the class and links to the page, but leaves out the student and the reason. Nobody is emailed until you choose someone.

### Upgrade notes

- Migration 310. No new permissions: choosing people by school needs **Safety Alerts** (Edit), and the other addresses need **Penalty Box Requests** (Edit). No change to the Zabbix template.
- Emails need a mail server under **Settings**.

---

## [0.73.5] - 2027-01-01

Automatic Database Promotion is safer with three or more servers, and works when the primary is off.

### Fixed

- **A standby that is cut off from the other servers never promotes itself** when there are three or more. More than half of the servers that aren't the primary have to say that they can't reach it. Before, a standby that got no answers decided alone.
- **A standby now promotes itself when the primary is really off**, if Automatic Database Promotion is on. It checked a status that only the primary could update, so it kept waiting.

### Upgrade notes

- No migration, no new permissions, and no change to the Zabbix template. Automatic Database Promotion stays off unless you turned it on.

---

## [0.73.3] - 2027-01-01

Scheduled backups can be sent to an SFTP server, such as a NAS.

### Added

- **Copies on an SFTP Server**, under Backup & Restore > Scheduled Backups, for super admins. ClassGuard sends each scheduled backup and the screenshots made with it. They stay encrypted with the backup passphrase.
- Sign in with a password, or with a key that ClassGuard makes.
- You accept the server's key once. If another server answers later, nothing is sent to it.
- You choose how many backups are kept there. A failed copy is tried again every hour, and the reason is on the page.
- Zabbix: "Backups not reaching the SFTP server", with a warning.
- After a backup is restored on another server, sending is off there until you turn it on, so that two servers don't use the same folder.

### Fixed

- Device lookups with an API token work on a standby server too.

### Upgrade Notes

- It's off until you set it up. Keep the backup passphrase somewhere outside ClassGuard too.
- Migration 309 adds to the help article about backups.
- Import the Zabbix template again for the new item.

---

## [0.73.2] - 2027-01-01

The passwords and tokens that ClassGuard keeps are scrambled in its database.

### Changed

- **Passwords, tokens and keys are scrambled in the database**: those of Google, Mosyle, Snipe-IT, OneRoster, email and the other integrations, network controllers, RADIUS clients, API tokens, and the keys of certificates. A copy of the database, such as a restore point, doesn't show them any more. ClassGuard does this by itself after the update, and with several servers once all of them are updated. Restore points made before this update still hold them readable.
- The key is `JWT_SECRET` in the `.env` file. If you load a copy of the database on a server with another one, System Health lists what to enter again. The encrypted backup from Backup & Restore works on new hardware as before.

### Added

- **Stored Passwords** on System Health: whether they are scrambled, and which ones can't be read. Zabbix warns about those after you import its template again.

---

## [0.73.1] - 2027-01-01

Old screenshots and chat files are deleted after a year, signing out covers every device, and System Health shows whether Ubuntu's security updates are on.

### Added

- **Settings > Sign-In**, for super admins: let only one emergency account sign in with a password, so that everyone else uses Google and its 2-Step Verification. Off until you turn it on. It asks for that account's password first, and if the account is ever turned off, passwords work for everyone who has one again.
- **Ubuntu Security Updates** on System Health: for each server, whether Ubuntu installs security updates by itself, when that last ran, how many are waiting and whether a restart is needed. Zabbix warns when they are off, or when a restart has waited for over 14 days. Import the Zabbix template again to get this.
- **Check the certificate** for each network controller. On Automatic, ClassGuard insists on a valid certificate from the first time the controller has one.

### Changed

- **Screenshots and chat files are kept for one year.** Before, they were kept forever. Nothing is deleted in the first 7 days after this update, and you can choose another time, or forever, under Settings > DNS & Retention. Alerts that are still open stay, however old.
- **Signing out ends your sign-in on all your devices**, and so does a new password.
- **The Zabbix agent no longer has access to Docker.** ClassGuard writes the container numbers to a file that the agent reads, with the same checks and alarms. Nothing to import. Zabbix's own "Docker by Zabbix agent 2" template stops working on ClassGuard's servers.
- **OneRoster syncs check the certificate** of your student information system. If a sync stops because of it, the page says what to do.

---

## [0.73.0] - 2027-01-01

Teachers request the Penalty Box for a student. An administrator decides, and releases the student.

### Changed

- **Live class and class page:** teachers see **Request Penalty Box**, with a reason, instead of putting a student in themselves. It is grayed out, and says why, when the student is already in the Penalty Box or a request is waiting. The server refuses it too.
- **Releasing a student** is now only for administrators.
- **Penalty Box page:** administrators approve or decline requests here, and teachers see their own requests and the answers. It is now also in the Admin menu, under **Alerts & Requests**, with the number of waiting requests.
- **Staff Analytics** counts the students a teacher requested or put in.

### Added

- People who may answer see a line at the top of ClassGuard when a request comes in. The teacher sees the answer in the live class.
- Permissions: **Request Penalty Box**, **Release from Penalty Box**, **Put in Penalty Box** and **Penalty Box Requests**. They replace **Penalty Box** (Edit).
- Zabbix: **Penalty Box requests waiting**.

### Upgrade notes

- Migrations 305 (requests) and 306 (help articles).
- The Teacher role can request. The Admin role can do everything. Your own roles that had **Penalty Box** (Edit) can still put students in and release them.
- To let teachers do it themselves, add **Put in Penalty Box** or **Release from Penalty Box** to the Teacher role.
- Students who are in the Penalty Box now stay in it until released.
- Import the Zabbix template again to see the new number.

---

## [0.72.1] - 2027-01-01

A new server joins a cluster with one click. Nothing has to be typed in Terminal.

### Changed

- **Join Cluster on the new server does everything by itself.** It copies the primary's database, keys and settings, and restarts as a standby, while the page shows how far it is. Before, it gave you a script to run in Terminal.
- **Joining asks for confirmation first**, because everything stored on the new server is replaced. If something goes wrong or the server is switched off halfway, it goes back to how it was and the page says why. You can then try again with a new invite.
- A server that joins is always a standby with a copy of the database, so the questions about its role are gone.
- The primary refuses a server with another version before the invite is used up, and a new server with the same name as another one gets a number behind its name.

### Fixed

- After a certificate was set up, opening ClassGuard by its domain name showed "Site Blocked" until the next update. It now works within about two minutes.
- A new or renewed certificate reaches the other servers within about two minutes. Before, they used it only after a restart.

### Removed

- Instructions on **High Availability** to set up the shared address by hand. ClassGuard does this by itself.

### Upgrade notes

- One migration (303), which updates the High Availability help article. No new permissions: joining and its progress are for super admins only. The Zabbix template stays the same.
- Servers that are already in a cluster stay as they are.

---

## [0.72.0] - 2027-01-01

All filtering is set in policies: build a policy, then apply it to networks, Google OUs, groups or students.

### Added

- **Networks inherit too.** With Policy Inheritance on, every device on the school network, staff and guests included, gets the District policy, then the policy for **All School Networks**, then the one for its own network. Students' own policies still apply in Chrome on top of that.
- **Google Managed Bookmarks** in a policy's Websites tab: a switch that opens the websites you bookmark for students in Google Admin. Each student gets the bookmarks of their own OU. ClassGuard reads them again with every Google sync, or with **Sync Now**. District blocks, limited lessons and Penalty Box still win.
- **Policy Map** has an **Everything** tab with networks and OUs side by side, and a **Networks** tab. **Check** can test a website for a device's address.
- **Policy Map > Inheritance** previews what would change on each network, and for students on it. **Check** for a student at school also lists the networks where the answer is different.

### Changed

- **The Global Allowlist is now the District Allow List**, in the District policy's Websites tab. It left the AI Classifier page. Its websites moved along and keep working as before.
- **Stays Open in Lessons** is set for each website on that list. It is on for the websites that were there, and off for new ones. With Policy Inheritance on, a website without it stays closed in Penalty Box too.
- The policy editor's **Websites** tab shows everything that blocks or allows websites in one place: blocklists, bookmarks, the District Allow List and your own. Type or paste many websites at once. **Blocklists** is no longer a separate tab.
- **Assignments** is now **Applied To**, and the **DNS Network Policy** setting is the choice **All School Networks** there.

### Upgrade notes

- Migrations 283 and 284. Nothing changes in what opens until you turn Policy Inheritance on.
- Blocks in the District policy will reach staff and guest devices at school. Put blocks for students only in the policy of the Students OU. The preview shows the difference.
- The District Allow List needs **Policies** (Edit) instead of **AI Classifier**. No change to the Zabbix template.
- Bookmarks need the Google scope and the Chrome Policy API from 0.68.5. Bookmarks set for a Google group are not read.

---

## [0.71.1] - 2027-01-01

Saving an integration no longer erases its saved address and token.

### Fixed

- **Integrations > Snipe-IT:** the settings show the saved address, and saving changes only what you typed. Before, choosing the MAC address fields and saving erased the address, the token and the OAuth client.
- **Integrations > Zammad > Connection** and **AI Classifier > AI Settings** had the same fault. A blank key or token now keeps the saved one.
- **AI Classifier:** choosing another provider clears the old one's key, model and address, so they never go to the new one.

### Upgrade notes

- No migrations and no new permissions. The Zabbix template stays the same.
- If an address or token was erased before this update, enter it once more.

---

## [0.71.0] - 2027-01-01

A map shows every filtering policy on your Google OU tree.

### Added

- **Policy Map** (Policies & Safety): the Google OU tree with the District policy on top, the policy at each OU and what it changes. Choose an OU to see everything its students get and which policy each part comes from. Groups and single students with a policy have their own tab.
- **Move Down** on the map takes a category, website or blocklist out of the District policy and blocks it in another policy, where lower levels can allow it.
- **The policy editor shows inheritance.** Settings, categories, blocklists and YouTube categories each have **Inherit**, show which policy they come from, and mark what is looser than the level above. Inherited websites and videos are listed too. New policies start with everything on **Inherit**.
- The **Policy** column in Users and the **Policy** card on a student's page are filled in. They were always empty.

### Changed

- **Check a Student** on the Policy Map replaces the Filter Simulator. It shows what each level says about a website and which one decides, at school or away from school. Old links still work.
- Policy Inheritance, with its preview, is now the **Inheritance** tab of the Policy Map.
- Anyone who can edit policies can change a policy's categories. That needed the Categories permission as well.
- The **Monitor only** choice for a category is gone. It never did anything.

---

## [0.70.0] - 2027-01-01

Filtering policies can inherit from each other, like settings in Google Admin. This arrives switched off.

### Added

- **Policy Inheritance** (Policies & Safety), switched off. Once it's on, policies work like settings in Google Admin: each Google OU, group and student inherits from the levels above and changes only what is set there. The closest level wins, except that what the District policy blocks stays blocked.
- **A preview before you turn it on.** It shows, for each group of students, which websites, categories, page addresses and settings would change and which policy causes it, which allowed websites the District policy or the DNS Network Policy would still block, and which websites students visited in the last 30 days would open or close. You can also look at one student.
- While it's on, blocklists belong to policies. All active ones go into the District policy, and a policy lower down can add more.
- While it's on, **Passive Mode** names the policy that really blocks a website, and the decision trace lists every policy that counts.
- New permission **Policy Inheritance**: View shows the preview, Edit turns it on or off. Only super admins have it at first.
- Zabbix: a new item says whether Policy Inheritance is on.

### Fixed

- **Copying a policy copies all of it.** Page address rules, allowlist-only mode, YouTube categories and videos, and the block on addresses made of numbers were left out.
- **Allowlist-only mode works for a policy assigned to a DNS subnet.** Devices on that network could open everything that wasn't blocked.
- Changes to the Global Allowlist reach students at once.

### Upgrade notes

- Nothing changes for students until someone turns Policy Inheritance on. Wait for the new policy editor, which comes in a later version, because today's editor can't show what a policy inherits.
- New Chrome extension (0.0.47). Every Chromebook should have it before you turn Policy Inheritance on.
- If you assigned an allowlist-only policy to a DNS subnet, that network now opens only the listed websites. Check the list before you update.
- Migration 280 adds a column to policies, and 281 adds a help article and updates the one about policies.
- Import the Zabbix template again for the new item.

---

## [0.69.1] - 2027-01-01

ClassGuard is now usable on a phone, and Bell Schedule shows every day again.

### Fixed

- On **Bell Schedule**, the table of periods was cut off: Friday, Saturday and **Delete** could not be reached on any screen size.
- The menu took up more than half of a phone's screen. On phones, tablets and narrow windows it now folds away behind a button at the top left, and the pages of a category open below it.
- The bar with your current class and the student search fits on a phone.
- The version at the bottom of the menu still said 0.68.7. It now always shows the installed version.

### Changed

- On small screens, the Help button is at the top instead of on top of the page.

### Upgrade notes

- Migration 275 runs by itself. It only changes a help article.

## [0.69.0] - 2027-01-01

Student computers with Windows or Linux get their own ClassGuard app.

### Added

- **ClassGuard for Windows and Linux.** Teachers can lock the whole computer, block apps and see the whole screen on student computers with Windows 10 or 11, or with Linux, the same as on Macs. It also records app use and screen time for the student who is signed in, and can close browsers other than Chrome. Download the installers under **Device Fleet > Windows & Linux App**. They already know your server.
- Blocking a common app, such as Discord or Microsoft Word, in a class with different computers blocks it on all of them.
- Permissions "Windows & Linux App" and "Update Windows & Linux PCs now". Only super admins have them until you tick them for a role.
- Zabbix: how many Windows and Linux computers have the app, were seen in the last 24 hours, and have a problem. Import the template again to get them.
- Help article "Windows & Linux App".

### Fixed

- On the live class page, a student at a Mac with the ClassGuard app was "Not online" while Chrome was closed, and their screen didn't show.

### Changed

- "Mac App Use" is now called "App Use", because it covers Windows and Linux too. The permission is called "App Use on Computers". Roles that have it keep it.

### Upgrade notes

- Migrations 270 and 271 run by themselves. Nothing changes for computers until you install the app on one.
- Students must not be administrators of the computer. An administrator is never locked.
- Linux needs a desktop that uses X11, such as Linux Mint. With Wayland, as on current Ubuntu, no app can lock the screen.
- The Windows installer isn't signed with a paid certificate, so Windows warns about an unknown publisher: choose **More info**, then **Run anyway**.

---

## [0.68.8] - 2027-01-01

Google Workspace settings have a page for each job.

### Changed

- **Integrations > Google Workspace:** a side menu replaces the second row of tabs, and every page has its own address. **Device & Directory Sync** is now **Sync**, **Account Type Rules** (before: Rules by OU) and **Service Account**. **SSO Login** is now **Google Sign-In**, and **YouTube Data API** is **YouTube Key**.
- **Sync** shows how many users and groups came from Google.
- **Service Account** copies all Google permissions with one click. The setup steps are in a new help article, **Google Workspace Setup**.
- The Chromebook list is only under **All Devices**. **View Chromebooks** opens it there.
- **Apply to Existing Users** waits until changed rules are saved.

### Upgrade notes

- Migration 269 (help articles). No new permissions: the pages need **Integrations**, view, and **Account Type Rules** is still for super admins. Buttons for syncing and saving are hidden without the edit permission. No change to the Zabbix template.

---

## [0.68.7] - 2027-01-01

System Updates shows the release notes of every version an update brings.

### Changed

- **Release notes before an update** cover every version between the installed one and the offered one, newest first. Each version is one line that opens. Before, only the newest version's notes showed.

### Upgrade notes

- No migration, no new permissions, and no change to the Zabbix template.

---

## [0.68.6] - 2027-01-01

Nobody has to copy the Chrome extension's key between servers any more.

### Added

- **A new install makes the key that signs the Chrome extension.** Before, someone had to make it in Terminal and add it to every server.
- **A server in a cluster without the key gets it from the primary**, encrypted, within a few minutes. This also works for a server that joined before the primary had one. A key that is already there is never changed, and only the primary can make one. It makes none while another server could have the key, or when an extension was made with a key that is now missing.
- **High Availability** shows whether each server has the key, and what it is waiting for if not.
- **Chrome Extension** shows the extension's ID before the OAuth Client ID is saved, because Google asks for it to make one.

### Fixed

- An update now rebuilds the Chrome extension on every server. Before, a standby went on offering the old version of the extension.
- **Chrome Extension** shows the settings for Google Admin in the form Google documents, with the server's address inside `Value`, and the current names of Google's menus.

### Removed

- `infrastructure/google-admin/forced-extension-policy.json`, which was out of date. The steps and settings are on the **Chrome Extension** page.

### Upgrade notes

- No migrations and no new permissions. The Zabbix template stays the same.
- Servers that already have the key keep it, and the extension's ID stays the same.
- A server that gets the key restarts its API once, which takes a few seconds.
- In Google Admin, look at **Policy for extensions** of the ClassGuard extension. If it says `{"serverUrl": "https://..."}`, replace it with the text from the **Chrome Extension** page.

---

## [0.68.5] - 2027-01-01

Reading the bookmarks you manage in Google Admin works.

### Changed

- **AI Classifier > Global Allowlist:** **Sync Google Managed Bookmarks** is now **Show Google Managed Bookmarks**. It lists the websites for each organizational unit and no longer puts them on the allowlist, which opens a website for everyone.

### Fixed

- Reading bookmarks uses the Google connection saved under **Integrations**, and asks Google for the right setting.
- Bookmarks set on lower organizational units and inside folders are found.
- If Google refuses, the page lists what to turn on.

### Upgrade notes

- Migration 268 (help article). No new permissions: it needs **AI Classifier**, view. No change to the Zabbix template.
- In Google, add the scope `https://www.googleapis.com/auth/chrome.management.policy.readonly` to ClassGuard's entry under domain-wide delegation, and turn on the Chrome Policy API.
- Bookmarks set for a Google group are not read.

---

## [0.68.4] - 2027-01-01

Removing a server from the cluster also ends its copy of the database, and the page shows how far copies are behind.

### Fixed

- **A server removed on the HA Cluster page stops copying the database right away.** Before, a connection it already had went on until it broke.
- The place where the database keeps changes for that server is removed with it, so logs for a server that is gone can't fill the disk.
- **Database lag** on a server's card shows how far its copy is behind. It was never filled in before.
- **Replay lag** under Database Replication shows a time in place of "[object Object]".

### Upgrade notes

- No migrations and no new permissions. The Zabbix template stays the same, but its warning that a server's database copy is falling behind works from this version on. It also counts a server that is off.
- The other servers of the cluster go on copying without a break.

---

## [0.68.3] - 2027-01-01

The choice between Stable and Development sits at the top of System Updates.

### Changed

- **Versions this server gets** is now a small switch beside the page title. What each choice means shows when you point at it, and again before you confirm a change.

### Upgrade notes

- No migration, no new permissions, and no change to the Zabbix template.

---

## [0.68.2] - 2027-01-01

Servers of a cluster are allowed to copy the database by name or address, kept up to date by ClassGuard.

### Changed

- **The list of servers that may copy the database** is made from the servers on the HA Cluster page. A server that is missing is added at once, and an address that no server uses any more is taken out after about 5 minutes. Before, part of the list was fixed.
- The examples in forms, comments and setup files use general addresses and names.

### Fixed

- A missing server address in `.env` is filled in during an update, with the address the server uses now.

### Upgrade notes

- No migrations and no new permissions. No change to the Zabbix template or the wiki.
- The database restarts once during this update, which takes about 2 seconds. Copying to the other servers goes on by itself.

---

## [0.68.1] - 2027-01-01

The primary server always holds the shared address.

### Changed

- **The primary takes the shared address back by itself** once it has worked for about 10 seconds, also after all servers restart. Before, the address could stay on a standby, where nothing can be saved.
- Under **Failover order**, the primary always comes first. The numbers decide which standby takes over.

### Fixed

- With numbers far apart, the address stayed on a server whose ClassGuard had stopped.

### Upgrade notes

- Migration 263. No new permissions, and no change to the Zabbix template.
- The address is away for a few seconds each time it moves. While the primary is updated, it goes to a standby and back.
- An old primary that another server took over from doesn't take the address back.
- This needs **Fail over if the ClassGuard API stops responding** to stay on, which it is unless you turned it off.

---

## [0.68.0] - 2027-01-01

DHCP keeps working when one of two servers is off.

### Added

- **Two servers give out addresses together.** One standby server keeps a copy of every address that was given out, and takes over 15 to 30 seconds after the primary stops answering. Devices keep their address. When the primary is back, it copies the list and continues. This starts by itself on servers that are already in a cluster.
- The DHCP page shows which server gives out addresses, whether the other is ready, and the addresses your router has to send requests to.
- Zabbix: "Second DHCP server ready", with an alarm when no server could take over for 30 minutes.

### Changed

- DHCP keeps its list of addresses in a file instead of the database, so it also works while the database is down. The existing list is taken over once.
- Saving a subnet that the DHCP server refuses no longer disturbs the subnets that run.

### Security

- The two servers only accept each other, over an encrypted connection with a certificate ClassGuard makes itself. Its private key is stored encrypted in the database, and as a file that only the ClassGuard API and the DHCP server can read.

### Upgrade notes

- Migration 262. No new permissions.
- If your router relays DHCP to ClassGuard, add the second server's own address.
- The servers need TCP port 8001 between them.
- With two servers, a change to a subnet or reservation pauses DHCP for about 5 seconds, or about 15 when the other server is off.
- DHCPv6 still runs on the primary only.
- Going back to a version before 0.68 with a restore point hands that version the current list of addresses, and the next update takes it back.
- Import the Zabbix template again for the new alarm.

---

## [0.67.4] - 2027-01-01

### Changed

- **A class that allows only some websites now opens only the teacher's list.** Before, every website on the school policy's own allow list stayed open too, so a long list imported from another filter left much open during class. A website on both lists still opens, also when the school blocks its category.
- Google sign-in and the websites on the **Global Allowlist** (AI Classifier page) stay open in such a class, now also in Chrome.

### Upgrade notes

- If every class needs a website, such as your learning platform, put it on the Global Allowlist or on the teachers' filters before you update.
- Migration 219 updates two help articles. No new permissions, and no new Chrome extension.

---

## [0.67.3] - 2027-01-01

### Fixed

- **Website list import: "Don't block" now opens a site that is on a downloaded blocklist.** The import never noticed that such a site was blocked, so it made no Allow rule and the site stayed blocked.
- **A wrong address no longer counts as a server error.** Looking up something that isn't a MAC address, or opening a DHCPv6 network that can't exist, now says so instead of failing with an error 500.

---

## [0.67.2] - 2027-01-01

### Changed

- **Only super admins see the passwords and keys saved in Settings and Integrations.** Others who may change settings see that one is saved and can replace it. They enter it again when they point it at another address. The Zabbix metrics token stays visible to them, because it has to be copied to Zabbix.
- **The database only accepts the other ClassGuard servers.** Until now, any device that could reach the server could try to sign in to it. The list follows the cluster by itself, for any number of servers.
- A configuration backup that isn't made by a super admin or the schedule leaves out the keys that the servers share with each other. Restoring one keeps the keys the server has.
- An account that is turned off can't renew its sign-in, and signing in with Google checks that the answer belongs to the browser that asked.
- ClassGuard's own pages only run their own scripts, and other websites can't show them inside a page.
- **Websites can't read the chat with the teacher.** The chat window in Chrome is now out of their reach, and they can't press **Raise Hand**.
- Names in exported spreadsheets can't run as formulas.
- Only real pictures are saved as screenshots.
- A student who opens hundreds of websites within a minute waits a few seconds until each one is checked.
- An administrator who views ClassGuard as a teacher can't open that teacher's Google Slides.
- Students see a short general message instead of details when something goes wrong on the server.
- The Chrome extension is now 0.0.46.

### Upgrade notes

- With more than one server: the order of updating doesn't matter. A new server that joins waits up to a minute until the primary server lets it in. The command from **High Availability** waits by itself.
- If another program reads ClassGuard's database directly from a different computer, it stops working. ClassGuard itself has nothing that does.

---

## [0.67.1] - 2027-01-01

### Changed

- **Pages that are already open follow the class too.** When a class with a filter or the Penalty Box starts, an open page that isn't allowed is covered by the usual message and muted. Nothing on it is lost, and it comes back when it's allowed again. The same goes for websites saved for offline use. Local web pages and `data:` addresses get the block page while only chosen websites are open.
- **The lock screen stays in front of everything in Chrome**, including full-screen video and games, pop-ups of the website, new tabs and Chrome's own pages. **Teacher Override** works as before.
- A code from staff no longer opens a website that the teacher blocks for the class.
- Blocked websites can't be shown inside another page in any form.
- The page shown for a website blocked by DNS says "your school account" instead of the name and email address.
- **Repeated urgent alerts are one alert.** If the same student has the same category again within ten minutes, **Screenshots** counts it on the first alert instead of sending another email, ticket and banner. After that alert is resolved or dismissed, the next one alerts again.
- **Limits for each student** on messages to the server, pictures, files, unblock requests and wrong codes, so that one device can't slow ClassGuard down for everyone. They are far above normal use, and count per account, so a school behind one address isn't affected. Unblock requests from people who aren't signed in have a wider limit for each address.
- The Chrome extension is now 0.0.45.

### Upgrade notes

- Chromebooks get the new extension by themselves within a few hours. A page that is open at that moment is covered or locked as well.

---

## [0.67.0] - 2027-01-01

### Added

- **Screenshots are copied to every server.** Until now the pictures were only on the server that received them, so losing it meant losing them. Each standby server now copies them within a minute or two, and catches up by itself after it was off. **Backup & Restore** shows how many each server has. If a picture is missing on the primary after a switch, it gets it back from the other server.
- **A deleted screenshot is deleted everywhere.** When ClassGuard deletes one, for example together with a test account, every server also removes the picture. It used to stay on the disk.
- **Screenshots are backed up.** Each scheduled backup now also makes a second encrypted file with the screenshots, using the same passphrase. Only the newest two are kept. Pictures of blocked pages that nobody started to review are left out.
- **Restore Screenshots**, for super admins. It only adds what is missing, so it's safe on a server in use.
- **Two totals in Zabbix**, each with a warning: screenshots that a server is still missing after an hour, and screenshots that could not be backed up.

---

## [0.66.0] - 2027-01-01

### Added

- **Safety alerts by school.** Under **Safety Alerts**, on the **Alerting** tab, add the counselor and principal of each school. They get the email first when one of their own students sets off an urgent alert, and you choose which alerts each of them gets: flagged pages, AI chats and filter bypass.
- **The district list hears later, if nobody has started on it.** That is 15 minutes unless you change it, or at the same time if you prefer. If the school's email can't be sent, the district list hears right away.
- The page shows who gets the email but can't open the alert in ClassGuard, and how many students have no school.

### Changed

- Nothing changes for a school until someone is added for it. The list you already have is now called **District List**.
- An email to the district list that fails is tried again for a day when it follows one to a school.

---

## [0.65.0] - 2027-01-01

### Added

- **Unprotected Devices.** A new page under **Device Fleet** lists the student Chromebooks and Macs that are in use while ClassGuard isn't working on them, with the student, the school and what to do. Devices of staff are left out.
  - **Chromebooks:** the extension never checked in, stopped checking in, or is an old version.
  - **Macs:** no ClassGuard app, the app stopped checking in or is old, Screen Recording or Location is off, or the website filter is off.
  - Devices that are only lying in a drawer are kept apart, and so are devices whose owner ClassGuard doesn't know.
- **Permission "Unprotected Devices".** Super admins have it. Add it to the other roles that need the page.
- **Two totals in Zabbix:** student Chromebooks and student Macs in use with a ClassGuard problem.

### Changed

- The Chrome extension, now 0.0.44, tells the server which Chromebook it's on. Chromebooks that don't report are listed from 3 days after the first one does, so all of them have time to update.

---

## [0.64.0] - 2027-01-01

### Added

- **Staff hear about unblock requests right away.** People who may answer them see a line at the top of ClassGuard, on any page, as soon as a request comes in. It goes away when someone answers.
- **Email alerts for unblock requests.** Choose the addresses with **Email Alerts** on the **Unblock Requests** page. The first request is emailed within about a minute, and later ones are collected for 10 minutes.
- **The person who asked gets an answer.** It appears in Chrome within about half a minute, or the next time they use Chrome, for up to 7 days. Staff also get it by email. You can add a message when you approve or deny.

### Changed

- The note on a denied request is now labeled as a note for staff. What the student reads is a separate message.
- A request can only be answered once. A second answer used to replace the first.
- The Chrome extension is now 0.0.43.

---

## [0.63.0] - 2027-01-01

### Added

- **The live class page has a new layout.** Every student's screen shows with their full name and device, and a line that says what needs the teacher: a raised hand, a blocked website or off task. Show only some of the students, sort them, and choose the size of the screens.
- **Request Unblock.** When the school blocks a website during class, the teacher asks for it on the student's card, for the class or only that student. The answer shows on the page, and an approved website is added to the class. This is the new permission "Ask for an unblock", which the built-in Teacher and Admin roles get.
- **Allow in Class.** When the class's own filter blocks a website, the teacher lets it through with one click.
- **A filter for some students.** Select them and choose **Change Filter**. It lasts until the class ends.
- **Off-task alerts** and **Student chat** switches for each class.
- **Timelines**, **Screenshots**, **Chat** and **ClassPulse** tabs.
- Open and close tabs, lock, and take screenshots for several students at once.

### Changed

- Where students are, raised hands and off task stay after the page is reloaded.
- Student screens show from the start. **Size > No screens** hides them.

### Fixed

- A raised hand or a new screenshot didn't always reach the teacher's page if the student hadn't opened a website for a few minutes.

### Upgrade notes

- Migrations 217 and 218 run by themselves. Custom roles don't get the new permission until you add it.
- Update the Chrome extension to 0.0.42. Until then, **Allow in Class** doesn't open a website in a class that blocks websites.

---

## [0.62.0] - 2027-01-01

### Added

- **My Classes** has a new layout. Each card shows the period, how many students use a Chromebook or a MacBook, and, while the class is going on, the time left. Choose when a class ends and its filter on the card itself. The card keeps both for next time.
- **A class can end by itself**: at the bell, after a number of minutes, or when the teacher ends it. The time can be changed during class.
- **The strip along the top** of the classroom pages shows the class in session, the next class today, and a search through the teacher's own students.
- **Co-teachers.** A teacher can let other staff teach a class with them. They see and help the same students. This is the new permission "Co-teachers", which the built-in Teacher and Admin roles get.
- **Import from Google Classroom.** Teachers can bring in the courses they teach. This is the new permission "Import from Google Classroom", which the built-in Teacher and Admin roles get.
- **Check a Website** shows whether a website opens for a class, and whether the school or the class's filter blocks it.
- **Student Groups** on the class page, such as lab tables.
- **Archive** a class, or **combine** two classes and separate them again.

### Changed

- The class page has the tabs Sessions, Students, Student Groups, Teachers and Settings. Past sessions have a table with the date, time, length, filter, students and blocked websites. Blurred pictures moved to Settings.
- **Administrators get the same class pages as teachers**, also from the new **Classes** in the Admin menu. Who can see every class starts with the ones they teach, and finds the others under **All classes**, with a search by class or teacher.
- Administrators also see classes that have no teacher yet.

### Fixed

- My Classes never showed that a class was in session.

### Upgrade notes

- Migrations 215 and 216 run by themselves. Custom roles don't get the two new permissions until you add them.

---

## [0.61.0] - 2027-01-01

Wi-Fi sign-in (RADIUS) keeps working on every server.

### Added

- **A warning 30 days before Google's certificate for Secure LDAP expires**, on the RADIUS / NAC and Secure LDAP pages and in Zabbix. Without it, Wi-Fi sign-in with Google accounts would stop from one day to the next.
- The Secure LDAP page refuses a certificate and key that don't belong together.

### Changed

- **Google's certificate for Secure LDAP reaches every server.** It was only on the server where it was uploaded. It is now kept encrypted in the database that the servers share, and ClassGuard moves an existing one there by itself.
- **FreeRADIUS has its own secret for asking ClassGuard about sign-ins**, kept encrypted and shared by the servers. It can't be used for anything else. An existing setup keeps working with the old secret until you turn that off on the RADIUS / NAC page.
- The sign-in addresses for FreeRADIUS always need a secret.
- The downloadable FreeRADIUS package asks the ClassGuard server it runs on, instead of going over the network.
- **PEAP is no longer offered for Wi-Fi sign-in.** It never worked with ClassGuard: it needs password hashes, which Google doesn't give out and ClassGuard doesn't keep. Devices use TTLS, as before.

### Fixed

- **A standby server refused every Wi-Fi sign-in**, because it tried to save a record in its read-only database first. It now answers by itself and sends its records to the primary server within seconds, or once the primary is back.
- **Access points that were offline during a sync were dropped** and couldn't sign anyone in once they were back. The update also brings back the ones dropped earlier.
- On the server, only FreeRADIUS can read its files with secrets now.
- Turning off an access point or switch under NAS Clients was undone by the next sync.

### Upgrade notes

- Migration 261. No new permissions.
- FreeRADIUS restarts once on each server to take its new secret. Then open RADIUS / NAC and follow the notice about the old secret. Only super admins see it.
- If you turned off an access point or switch that was found through your network controller, check it under NAS Clients after the update.
- Import the Zabbix template again to get the new certificate warning.

---

## [0.60.0] - 2027-01-01

Move DHCP and DNS from a Windows server, with a preview first.

### Added

- **Windows Import**, under DNS & Network. A script that only reads saves the setup of a Windows server to one file. ClassGuard shows what is in it and what can't be copied, and imports it switched off. **Import and turn on** brings along the addresses that devices are using at that moment, so they keep them.
- **Turn on** and **Turn off** for a DHCP subnet. If the DHCP server refuses a subnet, it stays off and the page says why.
- **Excluded Addresses** on a DHCP subnet: addresses ClassGuard never gives out.
- DNS records named `*`, which answer for every name without a record of its own.

### Changed

- The two older imports for a Windows scope and a Windows zone are replaced by Windows Import. They guessed the size of the network, left out excluded addresses and lease times, and started giving out addresses right away.
- A reservation can use any address in its subnet, not only one from the pool.

### Fixed

- The address of a reservation couldn't be changed.
- Turning a DNS zone back on had no effect until the next restart.
- A CNAME record only worked when it pointed to an IPv4 address in the same server's zones, one step away. It now also works for IPv6, across several steps and for names outside your zones.
- DNS records for services (SRV and MX) with a port, weight or priority above 32767 were refused.

### Upgrade notes

- Migration 260. No new permissions: each part of Windows Import needs Edit for DHCP, DNS Records or Network Infrastructure.
- Nothing is imported or turned on by the update.

---

## [0.59.0] - 2027-01-01

Servers update one at a time, so DNS and Wi-Fi sign-in keep working during an update.

### Changed

- **With more than one server, updates go one server at a time**, the primary first. The next server starts when the one before it has finished and answers DNS again. Before, all servers restarted at about the same moment.
- **If the update fails on one server, the rest don't start** and keep their version. System Updates then shows which servers are behind, with a button to update just those.
- An update only counts as successful when DNS works on that server again.
- Automatic Database Promotion waits for a primary that is being updated, for up to 20 minutes. If it then takes over, the old primary's unfinished update is marked as failed, so it doesn't hold up later updates.

### Fixed

- When the backend or the database is down, such as during an update, DNS keeps using the last policies it received, for as long as it takes. Before, it went back to an empty policy after about a minute. A student's own policy is kept for an hour.
- When Redis, which holds the website lists, is down or stuck, DNS keeps answering from memory: your own DNS records, your allowed and blocked sites, and every site that was looked up in the last day. For any other site it answers "server failed", so devices ask their next DNS server.
- A server that has never received a policy answers the same way, until the backend is up for the first time. Your own DNS records and forward zones still work, and Passive Mode still blocks nothing.
- For a few seconds after the DHCP server restarted, such as during an update, it refused devices that renewed their address, and those had to connect again. Now it only answers once it has its networks back, so a device keeps its address and renews a little later.
- After a restart, the DHCP server has its networks back within about 5 seconds instead of 15.

### Upgrade notes

- Migration 256. No new permissions.
- The update to this version still runs on all servers at once. It works one at a time from the next version on.

---

## [0.58.5] - 2027-01-01

### Fixed

- **An old primary server that comes back** after another server took over no longer gives out DHCP addresses next to the new one, and no longer takes the shared address. It stops DHCP within about half a minute and gives up the address within two minutes. **High Availability** says so on both servers, with the steps to add the old one again.
- **A server that is promoted** becomes the first in line for the shared address, so the address stays with the primary after the old one is added again.
- **Adding a second server** starts copying the database right away instead of after up to five minutes, and uses the database version that ClassGuard installs.

### Changed

- The High Availability warning in Zabbix also counts two primary servers. The template doesn't have to be imported again.
- The steps to move to a new server say to turn the old ones off first, because the backup also holds the shared address.

### Upgrade notes

- Update all servers. A server with an older version still shows that there are two primaries, but doesn't stop DHCP.

## [0.58.4] - 2027-01-01

### Fixed

- **The DNS filter no longer stops blocking on a busy day.** The server's general limit on requests also counted the DNS filter's own. With a few hundred students browsing, the server refused to tell it the policies for up to 15 minutes. Sites that only a policy blocks opened in DNS during that time; downloaded blocklists and ClassGuard in Chrome kept blocking. Wi-Fi sign-ins counted toward the same limit. Requests from ClassGuard's own parts don't count any more.
- **More than a few hundred Chromebooks can stay connected.** The web server ran out of connections, so some students got errors or no live updates. Tried with 1,000 pretend students.
- **A changed policy counts at once.** Chrome and DNS could follow the old one for up to two minutes, unless the policy was given to a student directly. Signed-in devices now hear about it right away, a few at a time, so a thousand devices take about 20 seconds.
- **Policies are worked out once instead of dozens of times.** When a page opened, each of its DNS lookups could ask the database for the same student's policy. With 1,000 students that made answers take 10 seconds or more.
- **A whole school can sign in from one public address.** Only failed sign-ins count toward the limit now: 20 for one account, 100 for one address in 15 minutes.
- **Students marked as deleted in OneRoster are turned off.** As with the Google sync, nobody is turned off when it would be a big part of the school. Staff, students with a Google account and students someone added to a class by hand are left alone. An administrator listed on a class is no longer added as one of its students.
- **The next free IP address is really free.** In IP Address Management, "next free" always offered the first address of a network, even when it was taken. It now skips addresses in use, the gateway and the range DHCP gives out. An address outside the network can't be added to it any more, and one left over from a deleted network can be added again.
- A wrong address, date or number gets a clear message instead of "Internal server error".
- Spreadsheets made from IP addresses, DHCP leases and the Device Fleet show a hostname that starts with "=" as text.

### Added

- The **Dashboard** and Zabbix warn when the DNS filter can't get its policies for more than a minute.

### Upgrade notes

- Re-import the Zabbix template to get the new warning.
- No migration and no new permissions.

---

## [0.58.3] - 2027-01-01

### Fixed

- **A policy for one organizational unit no longer reaches another with a similar name.** One for `/Students/Grade 1` also applied to `/Students/Grade 10`. It now applies to that unit and the ones below it. Bell schedules, student counts and the blocking check on the Categories page had the same mistake.
- **Raise Hand always reaches the class page.** It was lost when the student had opened no page for 5 minutes, and so were new safety pictures. A student added to a class now shows up in the live class within a minute instead of 5.
- **Codes from staff open the site in Chrome.** They only opened it in DNS, so a site blocked by the student's policy stayed blocked, and Chrome's block page had no box for a code.
  - The block page in Chrome now has one, unless codes are turned off under **Settings**.
  - The site opens for the student who typed the code, until the time is up, on both servers. It is listed under **Open now** on **Unblock Requests**, where it can be closed early.
  - A code also works on pages under the site, such as `www.example.org` for `example.org`.
  - A code never opens anything in a class that only allows some sites, in the Penalty Box or during a locked test.
  - A code made for one student is refused when ClassGuard can't tell who is typing it.
- A wrong end time for the Penalty Box or a wrong length for a locked test gives a clear message instead of a server error.
- **Restoring a backup file over 10 MB works.** It was refused before it reached ClassGuard. Files up to 100 MB are accepted now, and only there.

### Changed

- The Chrome extension is now 0.0.40.

---

## [0.58.2] - 2027-01-01

### Security

- The servers of a High Availability cluster have their own certificates and check each other's before they send anything. This is separate from the website's certificate, so renewing or replacing that one doesn't affect it. It starts by itself once every server has been updated, so **update all of your servers**. There is nothing to set up, and a cluster of one server isn't affected.
- The secret that servers share is replaced automatically once all of them have been updated.
- A new server needs the same version of ClassGuard as the primary. Invites are longer now, because they hold the primary's certificate. Invites made before this update no longer work.
- A standby's database copy also checks that it's talking to the primary.

### Added

- High Availability shows the state of the connection to each server.
- Zabbix has an alarm (High) when the connection between servers hasn't been encrypted for 30 minutes. Import the template again to get it.

### Fixed

- A server that joins a cluster now gets the Chrome extension's signing key when its settings file had no line for it. A server that joined earlier without the key needs the `EXTENSION_SIGNING_KEY` line copied from the primary's `.env` by hand.
- The result of an update is delivered later when the primary can't be reached at the moment it finishes.

---

## [0.58.1] - 2027-01-01

### Security

Install this update soon.

- **Google sign-in in the Chrome extension** only accepts sign-ins made for ClassGuard's extension, by verified accounts in the school's domains. The domains under **Integrations ▸ Google Workspace** now count there too, and so do the domains of accounts from the Google sync. While no domain is set, people who already have an account can sign in as well.
- **Adding, changing and removing servers** under High Availability takes a super admin, and so does making an invite for a new server. The invite is shown once.
- **Names, secrets and addresses typed in ClassGuard** are checked before they go into RADIUS, Keepalived, time server and Zabbix settings on the server. A RADIUS client with a space or quote in its short name no longer stops RADIUS from starting.
- **The server and DNS** ignore malformed messages from a browser or device instead of restarting.

### Added

- **Integrations ▸ Chrome Extension** shows when a sign-in was refused because it was made for another app, with its client ID.

### Upgrade notes

- Invites for new servers that haven't been used stop working. Make a new one under High Availability.
- Roles with Edit or Delete for High Availability keep View. Super admins do the rest.
- If Chromebooks can't sign in after this update, look under **Integrations ▸ Chrome Extension** for a refused client ID.
- To see whether an outside Google account ever got in, search for `@gmail.com` under **Users**. The Google sync turns off accounts that aren't in your directory.
- Migration 245.

---

## [0.58.0] - 2027-01-01

### Added

- **My Filters does more.** A filter can now allow only some websites or block some, by address or by kind, such as games. It can also open websites for everyone when class starts, limit how many tabs a student can have open, and block apps on MacBooks.
- **Share filters.** Teachers share a filter with other teachers or a group, who can use and copy it, or also change it. They can also suggest it as a school filter.
- **Import and export filters** as a file.
- **School Filters**, a new page under Policies & Safety: filters every teacher can use, and the ones teachers suggested. It has its own permission, "School Filters".
- The filter editor marks websites the school blocks.

### Changed

- The Start Class window now offers school filtering only, a saved filter, or a list just for this class. "Scenes", "Focus" and "Monitor only" are gone from the pages. Everything is called a filter.
- On the network, a website a teacher allows also follows the DNS Network Policy, as it does outside class.
- Each past session shows the filter it used.

### Fixed

- **A website the school blocks opened during class if the teacher's list had it.** The school's blocks now always win, in Chrome, on the network and on Macs.
- A site opened by an approved unblock request now also opens during class, if the teacher's filter lists it.
- Network lookups during a class without a filter are now kept with that class too.
- A part of a listed site that the school blocks by its lists, such as a games address under a site the teacher allows, stays closed during class, also away from school.

### Upgrade notes

- Migrations 212 and 213 run by themselves. Saved filters stay and work as before.
- Opening websites, the tab limit and blocking websites for a class in Chrome start once Chrome has updated the ClassGuard extension to version 0.0.39, which happens by itself.

---

## [0.57.5] - 2027-01-01

### Changed

- Zabbix shows a failed or overdue sync as an error (High) instead of a warning: Google users and groups, Google devices, Google Classroom, OneRoster, Mosyle, Snipe-IT, Zammad, Infosec IQ and network controllers. Website lists stay a warning, because they keep blocking with their last download.
- Only integrations that are set up count. Turning one off ends its alarm within a few minutes.
- A failed sync that is also overdue gives one alarm instead of two. Each alarm names the page in ClassGuard with the reason and links to it.
- The Zabbix template can be on a host for the shared address and on one for each server at the same time. One host raises the alarms, preferably the one for the shared address, and another takes over when it stops asking for 15 minutes. Until then, new alarms can be up to 17 minutes late. Only "no answer" comes from every host. The wall dashboard's graphs show each server once.
- The Open Problems lists on both Zabbix dashboards show the worst problem first. They showed the newest first, so an older problem could be pushed out of sight.
- Mosyle, Snipe-IT and Google devices are also read every 30 minutes for RADIUS. That now counts as a sync, so an error clears as soon as one works again, and a new problem shows the same day.

### Added

- Zabbix has an alarm when a Google sync turned nobody off because many accounts are missing (High), and when a sync left some people or groups out (Warning).
- A failed Infosec IQ sync shows its reason on the Integrations page, and Infosec IQ can be turned off there.

### Upgrade notes

- Under Integrations ▸ Zabbix, download the template and the wall dashboard again and import both. Migration 228 adds a column for OneRoster problems and 229 a table with the Zabbix hosts that read ClassGuard.

---

## [0.57.4] - 2027-01-01

### Added

- **Monthly filtering report by email.** Enter addresses under **Reports** and ClassGuard sends last month's filtering report early on the 1st, as proof for E-Rate audits that the filter was working. It holds no student names. **Send Last Month's Now** sends it right away.
- **Every monthly report is kept.** ClassGuard never deletes one. They are in the scheduled backups and restore points, and on every standby server. Restoring a backup file adds the ones that are missing and leaves the rest.
- **A failed email doesn't go unnoticed.** The reason shows next to the report, ClassGuard tries again every morning, and Zabbix warns about it.

### Changed

- The **DNS Filtering Report** also shows on how many days the filter was used, which blocklists and categories were on, and how much Passive Mode let through.

### Fixed

- Tables in PDF reports had their headings on different lines, and the part after a table moved to the right.

### Upgrade notes

- The monthly report is off until someone enters an address. Email has to be set up under **Settings**.
- Going back to a restore point also goes back to the monthly reports it held. Keep the emailed copies too.
- Re-import the Zabbix template to get the new warning.
- Migration 203 adds a table and updates the help article. No new permissions: **Reports** covers this. View shows the reports, and Edit changes the addresses and sends them.

---

## [0.57.3] - 2027-01-01

### Fixed

- **Downloaded blocklists and categories now block in students' Chrome, also away from school.** Only the school's DNS filter used them before, so a listed site opened at home. Chrome now asks ClassGuard about each site as it starts to open. The page may show for a moment the first time. After that the device stops the site by itself.
- **Policies for On-Campus or Off-Campus only now apply in Chrome and on Macs.** They were ignored, so a student with only those got neither. A device is at school when its address is in a subnet listed under **IP Address Management**. Chrome follows a change of place within about a minute.
- **"Why?" and the Filter Simulator look at the student's own policy too**, so a site that only Chrome blocks is no longer shown as allowed.

### Upgrade notes

- **Check your policies before you turn Passive Mode off.** A category that a student's policy blocks now really blocks at home and at school, and On-Campus and Off-Campus assignments start to count. **Passive Mode** shows what would be blocked.
- If devices at school reach ClassGuard from your public address, add that address as a subnet under **IP Address Management**. Otherwise they count as away from school.
- If a device can't reach ClassGuard, sites it already blocked stay blocked, and other sites open.
- Pages inside another page (frames) aren't checked against the downloaded lists away from school.
- Migration 202 updates a help article. No new permissions. Students' Chrome needs version 0.0.38 of the extension, which updates by itself.

---

## [0.57.2] - 2027-01-01

### Fixed

- **Pages that Chrome blocks are now recorded.** Only blocks by the school's DNS filter showed up before. A page that Chrome stopped left no trace in Browser History, in a class's history or in the live class. Now each try shows there as blocked, with the reason, at school and at home. It's saved like any other visit: the address, the time and the student.
- Reasons for a block are written in words, such as "not on the allow list", instead of `default_deny`.

### Added

- The **DNS Filtering Report** has a section with the pages blocked in students' Chrome, and the sites blocked most often there.

### Upgrade notes

- Migration 201 updates two help articles. No new permissions. Blocked pages from before this update can't be added afterwards.
- Students' Chrome needs version 0.0.37 of the extension, which updates by itself.

---

## [0.57.1] - 2027-01-01

### Changed

- **Policies set to "Block by default" now really block in students' Chrome.** Until now this only worked on the school network, for the DNS Network Policy, and in other browsers on Macs. In Chrome, every site still opened. After this update, a student with such a policy can only open the sites it allows, at school and at home. Sites the school always allows, Google sign-in and ClassGuard itself stay open. Passive Mode turns it off, like other blocking. **Check your policies before you turn Passive Mode off**, including ones imported from GoGuardian: **Policies** now marks each one and shows how many students get it.
- **Safety banners only reach people who can act on them.** The red banner for an urgent safety alert went to every signed-in staff member, and its button opened a page that teachers can't open. Now it goes to people whose role includes **Screenshots**, and the filter bypass banner to people whose role includes **Safety Alerts**. Emails go to the same people as before.

### Fixed

- **"Request to unblock this website" works on the block page in Chrome.** The button did nothing. The page also names the site that was blocked. It could show the site the student came from, or none.
- **The parent report lists flagged safety events without an AI service.** It said there were none unless an AI service was connected. It now lists web pages with a risk score of 60 or more and leaves out what staff dismissed. It doesn't cover AI chats.

### Upgrade notes

- Migration 200 updates four help articles. No new permissions.
- Students' Chrome needs version 0.0.36 of the extension, which updates by itself.

---

## [0.57.0] - 2027-01-01

Repairs for DHCP and DNS, found while trying them out for a school that wants ClassGuard to take over from Windows Server.

### Added

- **DNS Forward Zones** take several servers for one domain. ClassGuard asks the first, and the next one if it doesn't answer.
- The DHCP server is reported as stopped in Zabbix when it runs but has lost its networks, because it gives out no addresses then.

### Changed

- **DNS servers on a DHCP subnet can be left empty.** Devices then get the addresses of all your ClassGuard servers. Before, the field was filled in with 127.0.0.1, which tells a device to ask itself, and nothing loads. Subnets that still had it are changed to empty.
- **An upstream DNS server that stops answering is skipped** after three tries, and tried again every 30 seconds. Before, every new lookup waited 4 seconds for it. The servers are still asked one at a time, in your order.

### Fixed

- **DHCP gave out no addresses for up to 10 minutes after a restart**, such as an update. ClassGuard now notices within about 15 seconds.
- **Devices couldn't renew their address directly**, because DHCP told them to ask an address inside Docker. It now gives the server's own address.
- **Active Leases was always empty**, and **Force Expire** failed. Address Management and the automatic DNS names, which use the same list, work again too. For IPv6, the time left on a lease was always shown in full.
- Changing a subnet's lease time had no effect.
- Turning DHCP off for a subnet in IP Address Management took up to 10 minutes.
- The **Boot File** button under DHCP options used a name that the DHCP server refuses, which also blocked every later DHCP change. Options added with it are corrected.
- **When ClassGuard's own service was down, DNS switched to 1.1.1.1 and 8.8.8.8** for up to a minute and forgot the forward zones. It now keeps using the last ones you saved.
- Forward zones answered "no record" for names that don't exist and for servers that are down. Devices now get the real answer, so they can try their other DNS server.

### Upgrade notes

- Migration 194. No new permissions.
- If DHCP is in use, check the DNS servers and lease time of each subnet after the update. A lease time that was changed earlier takes effect now.
- Make sure your router relays DHCP to the primary server's own address, not the shared one.

---

## [0.56.8] - 2027-01-01

### Added

- **Turn an account back on.** The Users page now shows which accounts are off and why, and can list only those. **Turn on** lets the person sign in again, there and on the person's own page. Each use goes in the audit log.
- An account that is off because the person isn't in Google is turned off again at the next sync if they still aren't there. The page says so.
- A new permission, **Turn accounts back on**, for people who aren't super admins. Nobody can turn on an account that is allowed to do more than their own.

### Upgrade notes

- Only super admins have the new permission at first. Add it to a role under Roles & Permissions.
- Migration 227 updates two help articles.

---

## [0.56.7] - 2027-01-01

### Fixed

- On the Zabbix wall dashboard, the CPU, memory and disk graphs stayed empty when the host's visible name in Zabbix differed from its host name.
- In Zabbix, "last run failed" for blocklists and category lists never got a value and could keep an old error. It now says whether the last download failed, and the alarm for a list that keeps failing for an hour works.

### Added

- The Blocklists page shows why a list's last download failed.
- The Zabbix steps say which host to use when you also have a host for the shared address or for each server.
- Zabbix gets the number of sites on category lists. It takes the place of "Sites on Blocklists" on the Filtering page of the Zabbix dashboard, which only counted the separate Blocklists page.

### Upgrade notes

- Under Integrations ▸ Zabbix, download the template and the wall dashboard again and import both. Migration 226 adds a column for the blocklist errors.
- Hosts made with the Zabbix file from before 0.46.0 have old items beside the new ones. The wiki says how to remove them.

---

## [0.56.6] - 2027-01-01

### Fixed

- When someone's email address changed in Google, such as after a new last name, the Google sync and the Google Classroom sync stopped with an error, and that person couldn't sign in with Google. They now keep their account, classes and history under the new address.
- When Google gave an old address to someone new, that person took over the old account. They now get their own. The address of the old account then starts with "former-".
- The Google sync turned off accounts made in ClassGuard with a password, unless their address was also in Google. It now leaves them alone.
- OneRoster: people who share an address no longer end up as one account.

### Changed

- One person or Google group that can't be saved no longer stops the Google, Google Classroom or OneRoster sync. Everything else is updated, and the page names what needs a look and why. The audit log in the database keeps that too, and every changed address.
- **Sync users/groups** now has the same stop as the nightly sync. When more than 20 accounts and 5% of the school (it was 25%) are missing from Google's list, both turn nobody off. The message says how many are missing and from which organizational units, and a separate button turns them off after you confirm.

### Upgrade notes

- Migration 225 updates a help article. Accounts the sync turned off before this version stay off.

---

## [0.56.5] - 2027-01-01

### Fixed

- The Google Classroom sync stopped with an error at the first course, so it never brought in any classes. It now works, and can be repeated.
- The InfoSec IQ sync didn't save who finished each training campaign. The next sync fills that in, and any problem is now in the server's log.
- Assigning a policy through the `/assignments` endpoint always failed. The website doesn't use that endpoint, so assigning policies there wasn't affected.

### Upgrade notes

- Migration 214 makes each Google Classroom id belong to one class. If several classes share an id, the oldest keeps it. The others stay, with their students.
- To start the Google Classroom sync, click **Sync Now** for it on the Roster Sync page once. After that it also runs every night.

---

## [0.56.4] - 2027-01-01

### Fixed

- Under Content Categories ▸ Sources, a sync said "Sync complete" in green even when lists had failed. It now names the lists that failed, with the whole reason for each, in place of a shortened one.

### Upgrade notes

- No migration, and no new permissions.

---

## [0.56.3] - 2027-01-01

### Added

- **Unblock Requests: open a site for policies or the whole district.** When you approve a request, you can now choose one or more policies, or the whole district, besides a class, a group or a student. The policies of whoever asked come first.
- You see how many students your choice reaches before you approve it. ClassGuard keeps who approved it and why, and **Open now** shows the reason.

### Changed

- Opening a site for a policy or the whole district also needs the "Policies" permission (Edit), and a reason. Closing one early needs that permission too.

### Upgrade notes

- Migrations 210 and 211 run by themselves. Sites that are open now stay open.
- Categories that schools must block by law (CIPA) still can't be opened this way.

---

## [0.56.2] - 2027-01-01

### Added

- **Passive Mode shows which policies would block each site.** A new **Blocked by** column lists every policy that would have blocked it for the students who tried it, and the DNS Network Policy if it would too. Blocklists apply to every device, so they're listed by themselves.
- You can show the results of one policy only. The CSV and the comparison with another filter name the policies too.

### Upgrade notes

- Results from before this update don't say which policy, and show **Not recorded**.
- Two migrations: one adds the policies to the results, without changing any counts, and one updates the help article.
- No new permissions: "Passive Mode results" covers this. Results still hold no student names.

---

## [0.56.1] - 2027-01-01

### Removed

- The Classic DHCP view, an old page linked from IP Address Management. The DHCP and IP Address Management pages do its work, and its address now opens the DHCP page. Its colored map of addresses is gone; the address list of each subnet shows the same information.

### Added

- A subnet under IP Address Management now warns when an address you documented is inside the DHCP pool but isn't reserved, because DHCP could give it to another device.

### Fixed

- Addresses reserved on the DHCP page now show in their subnet under IP Address Management right away.

### Upgrade notes

- Addresses without a subnet are moved into the subnet that holds them (migration 193). Nothing is deleted.

---

## [0.56.0] - 2027-01-01

### Added

- **Copies on Other Servers** under **Backup & Restore**. Always shows for each server whether its copies of the restore points are up to date, how many it has, when it last checked, and what is wrong if it isn't up to date. Says so when there is no other server.
- A server that can't connect to the primary's database, or whose copying job has stopped, now reports why. Until now that was only in its own log.
- The page says that scheduled encrypted backups aren't copied to other servers.

### Changed

- The button to go back to a restore point is now called **Restore**. The one for an encrypted backup file is called **Restore From This File**.

### Fixed

- A server whose role isn't "standby" was left out of the list of copies without a word.

---

## [0.55.0] - 2027-01-01

### Added

- **A Zabbix dashboard for a screen on the wall**, under Integrations ▸ Zabbix. It fills one full screen with whether the servers, DNS filter and internet work, the main numbers, and ClassGuard's open problems, large enough to read from across a room. One spot changes every 10 seconds: DNS queries and students, then CPU, memory and disk for every server, however many there are. A server that is offline says so there. It includes DHCP and Wi-Fi sign-ins when ClassGuard handles them, and otherwise shows safety alerts and the web certificate. It needs Zabbix 8.0.

### Changed

- On the Zabbix dashboards, Passive Mode is red when on, with how much would have been blocked, and green when off. This replaces the separate "Would have been blocked" tile. Titles are in title case.
- The Zabbix dashboard shows "All Online", or "2 of 8 Offline", in place of the number online. Before, the tile stayed green with one server of two down.

### Upgrade notes

- Download the template again under Integrations ▸ Zabbix and import it, then download and import the wall dashboard. No migrations.

---

## [0.54.2] - 2027-01-01

### Added

- Every change on GitHub is now tried on a full server before it's merged. The check installs the stable version with sample data, updates it to the new code, and makes sure that no data is lost and that sign-in, DNS and the Chrome extension download still work.
- The same check opens every page of the website in a browser, clicks every link in the menu as an admin and as a teacher, and starts and ends a class.

### Upgrade notes

- Nothing changes on your servers. No migrations.

---

## [0.54.1] - 2027-01-01

### Fixed

- **Clearing a test account** with `clear-test-account.js` now also deletes its AI chats, and takes the student's name off sites in Site Review.
- The Roadmap page in the wiki listed Mac app features as planned that came with 0.47.0. It also matches the current plan for the servers.

### Upgrade notes

- No migration, and no new permissions.

---

## [0.54.0] - 2027-01-01

### Changed

- **The long menu categories are split into subcategories.** Policies & Safety, DNS & Network, Device Fleet and System show their pages under headings, such as **Student Activity** or **Servers**, in the flyout menu and the full list. The headings and the pages under them are in alphabetical order, and no page takes an extra click.
- New work goes straight to the stable version on `main` for now, with normal version numbers. The choice under **System Updates** and the `dev` branch stay, for when a separate development server is in use. `CONTRIBUTING.md` has the steps to switch.

### Upgrade notes

- Migration 191 adds a sentence about this to the Dashboard help article.

---

## [0.53.0] - 2027-01-01

### Added

- **Stable and development versions.** Under **System Updates**, a super admin chooses which versions the servers get: Stable, for servers the school depends on, or Development, for a test server that gets every new version right away. The choice counts for the whole cluster. Admins can see it.
- On GitHub, `main` holds the stable version and the new `dev` branch takes new work first. Development versions are marked as pre-releases, and the release marked "Latest" is the stable one. The wiki describes the stable version.
- `scripts/make-stable.sh` prepares a tested version to become the stable one.

### Changed

- An update never installs a lower version. Until now, any different version on GitHub was offered as an update.
- If an update didn't finish, ClassGuard doesn't carry on with an older version from the other channel.
- The update channel stays as it is when you go back to a restore point or load a backup file.

### Fixed

- Registering a standby server could stop the primary from downloading updates, because the list of standby servers is a changed file in the ClassGuard folder.

### Upgrade notes

- Existing servers start on Stable, which is the branch they already follow. Choose Development on a test server.
- Migration 190 adds the help text.

---

## [0.52.2] - 2027-01-01

### Changed

- **The pages inside each menu category are now in alphabetical order**, in the flyout menu and the full list, for admins and teachers. The categories themselves stay where they were.

---

## [0.52.1] - 2027-01-01

### Changed

- GitHub's checks now run on Node 26, the same version the servers already use. Until now they ran on Node 20, so a problem that only shows up on the servers' version could pass them. Node 26 gets long-term support until April 2029.
- The tools that build and sign the Chrome extension are up to date: crx 6, webpack-cli 8 and webpack 5.114.5. The extension keeps its ID, and devices that have it keep getting updates.
- New test: a signed extension package must keep the ID that belongs to its signing key.

### Removed

- The patch that kept crx 5 working. crx 6 doesn't need it.

---

## [0.52.0] - 2027-01-01

### Changed

- **Passive Mode and Dry Run Mode are now one thing: Passive Mode.** When you turn it on, choose how long: 30 minutes, 1, 2 or 4 hours, or until you turn it off. With a time, blocking starts again by itself. While it's on, **Change end time** gives it a new end, or none, without blocking anything in between.
- It always works the same way, so a short Passive Mode also turns off safe search, YouTube limits and the limit to school Google accounts in Chrome, and your test classes still get blocking. Dry Run Mode left those settings on and had no test classes.
- The bar at the top shows when Passive Mode ends.
- The "Dry Run status" permission is now called "Passive Mode status". It lets someone see that bar, and every role keeps it as it was.

### Removed

- The **System ▸ Dry Run Mode** page and its `/api/v1/dry-run` address. Old links to the page open Passive Mode.
- The Dry Run Mode item and its alert in the Zabbix system template. Passive Mode is still there.

### Upgrade notes

- If Dry Run Mode is on while you update, it becomes Passive Mode and still ends at the time you chose.
- If you use the Zabbix system template, import the new one from **Integrations ▸ Zabbix** with **Delete missing** ticked. With the old one, an alert about Dry Run Mode that is open during the update stays open.
- One migration, for the help articles.

---

## [0.51.0] - 2027-01-01

### Added

- **Open now**, on the Unblock Requests page: every site that is open because a request was approved, with a button to close it early.

### Changed

- **Approving an unblock request opens the site.** You choose who can open it (the student, their class, or another class, group or student) and for how long, from 1 hour to until someone closes it. Before, approving only marked the request. Penalty Box requests work as before.
- Sites approved this way stay closed during a Focus lesson, the Penalty Box or a lockdown test. Categories schools must block by law (CIPA) can't be opened.

### Fixed

- An override code is also refused for a page under a site in a category schools must block by law, and allowed once someone has corrected the category by hand.

---

## [0.50.0] - 2027-01-01

### Added

- **Google users, groups and class rosters update every night** at 1:00 in the school's time zone. A source joins once someone has synced it by hand.
- If more than a quarter of the Google accounts seem to be gone, the nightly sync turns nobody off and says so on the Integrations page.
- The Zabbix template alerts when one of these syncs fails or hasn't worked for 36 hours. It finds them by itself, so there is no new template to import.

### Changed

- People who left a Google group, and students who dropped a class in Google Classroom or OneRoster, are now removed in ClassGuard too. Before, a sync only added people. Students a teacher added by hand stay.
- Google Classroom uses the service account from Integrations > Google Workspace. Before, it needed a key file on the server.

### Fixed

- A Google Classroom sync that fails now shows why on the Roster Sync page.
- New people are put in their Google groups in the first sync, not the second.

---

## [0.49.0] - 2027-01-01

### Added

- **Restore points are copied to every standby server**, so they also survive losing the primary. Each copy is checked against the original. Backup & Restore shows which server has which ones, and whether the last copy worked.
- If the primary is lost, a standby that is made the primary can go back to its copies. Until then, Backup & Restore on the standby lists what it has.
- The Zabbix template warns when the newest restore point hasn't reached every server after two hours. Download and import the template again to get this.

### Changed

- Deleting a restore point deletes it on every server.

### Upgrade notes

- Update when few people are online. Both servers update at about the same time, as with every update, and ClassGuard restarts on each of them. Pages stop answering for a minute or two, and DNS lookups can fail for a moment.
- This update also restarts the database once on each server, to let it read the restore point folder. That usually adds a few seconds, longer on a busy server. Nothing has to be done by hand.
- Copying starts once both servers have this version. Standby servers then also hold student data unencrypted, in `/var/backups/classguard/restore-points`, readable by root only.
- If you use the Zabbix template, download and import it again.

---

## [0.48.0] - 2027-01-01

### Added

- **Screen Time by day and type of device.** Click a student to see each day, and how much was on a Chromebook, a Mac or a PC.
- **One screen time total per student** across Chromebooks, Macs and Chrome on PCs, on the Screen Time page, in parent reports and in teacher usage. Time on two devices at once counts once. On Macs with the ClassGuard app, the whole Mac counts.
- **Choose how long screen time and Mac app use are kept** under **Settings > DNS & Retention**: 90 days, 180 days, 1, 2 or 3 years, or forever.

### Changed

- **Screen time is deleted after a year**, like Mac app use. Until now it was kept forever. **Before you update:** the first cleanup waits 7 days after the update, and deletes for good what is older. To keep more, change the setting in that time.
- **Screen time in Chrome counts reading and watching.** Time counts until 10 minutes after the last touch, instead of 1, or as long as your school chooses under **Settings > DNS & Retention**. Devices follow a change within a minute. Videos, calls and full-screen presentations count without a touch, for up to 2 hours. Needs version 0.0.35 of the extension, which updates by itself.
- **Time without internet counts.** The device keeps it and sends it once it's online again.
- **Staff aren't recorded** in screen time anymore.

### Fixed

- A device that was closed while in use kept adding to screen time until it was used again. Totals for past days are corrected too.
- Time over midnight is split between the two days.
- Teachers see the screen time of their own students again.

## [0.47.0] - 2027-01-01

### Added

- **Lock the whole Mac.** On Macs with the ClassGuard app, **Lock** now covers the whole Mac instead of only Chrome. It unlocks when the teacher says so or ends the class, and by itself after 2 hours.
- **Lock All** and **Unlock All** on the live class page, for the whole class or the students you ticked.
- **Block Apps** on the live class page. Closes an app on students' Macs and keeps it closed for up to 4 hours or until the class ends.
- **See the whole Mac screen** in **Show Screens** and **Live View**, not only the Chrome tab. Pictures are never saved, and the ClassGuard icon on the Mac turns into an eye while someone is looking.
- **Close browsers other than Google Chrome** on students' Macs, under **Device Fleet > Mac App**. Off by default.
- **Filter websites in every app** on students' Macs, under **Device Fleet > Mac App**. Blocks whole sites by name in Safari, Firefox and everything else, on and off campus, with the student's own policy. Off by default.
- **Mac App Use.** Shows which apps students use on their Macs, when and for how long, by school, class or student. Every app is marked **In use** or **Background** (open behind another app), and you can filter and sort by that. Click a student, then a day, to see at what times each app was used. Teachers see their own students under **Classroom**; everyone's is under **Device Fleet**. Only app names and times are saved, and they're deleted after a year. Macs assigned to staff aren't recorded.
- **Screen time for the whole Mac**, on **Mac App Use**. Counts only while the screen is on, unlocked and in use. It stops after 10 minutes without touching the Mac; choose 5 to 30 minutes under **Settings > DNS & Retention**. Videos and presentations go on counting for up to 2 hours. Background apps never add to it. The **Screen Time** page still counts time in Chrome only.
- **Choose when app use is recorded** under **Device Fleet > Mac App**: all the time (the default), school hours only, or off.
- **Teacher Override.** A screen that a teacher locked now has one button, **Teacher Override**, in Chrome on Chromebooks, PCs and Macs, and in the Mac app. With a staff member's own code it unlocks the student's devices and the card on the class page. It works for any student. A code ends one lock: if a teacher locks the screen again, it has to be typed again.
- **The lock screen says who locked it**, such as "Terry Teacher has locked your screen", under the ClassGuard logo and with the teacher's message.
- **Staff Override Codes.** Every staff member makes their own code under **Classroom > My Override Code**. Under **Device Fleet > Staff Override Codes**, admins can replace a code or turn it off. Nobody can see another person's.
- **Lock and override history** on each student's page, and for all students under **Staff Override Codes**. Lists every lock with who did it, the class, the message, the devices and how it ended, and every override code that was typed, right or wrong. Can be filtered and exported. Nobody can change or delete an entry, and they're kept for a year. Locks from the past year are included as far as ClassGuard recorded them.
- **Three more permissions:** "Lock and Override History" (View), "Staff Override Codes" (View, Edit), and "Pause Mac setup" for tech staff, whose code also pauses the setup screen. Only super admins have them until you tick them for a role.
- **Update now** in the list of Macs, for one Mac, the ones you tick or all of them. They update within a minute instead of within an hour, and the list shows which are done, offline or failed. Only ClassGuard restarts, and students can't put it off. Needs version 0.5.0 of the app and the new permission "Update Macs now".
- **Students can't stop the Mac app.** If one unloads or pauses it, it runs again within a minute.
- **Uptime** in the list of Macs: the time since each one last restarted.
- **Each Mac gets its own key.** Until now all Macs shared one, so one Mac could report as another. After erasing a Mac or reinstalling the app, click **Allow new key** in the list.
- **New permission, "Mac App Use"** (View). Only super admins have it until you tick it for a role. Teachers use their existing **Student activity** permission.

### Changed

- **Downloads for Macs have a clear name and version**, such as `ClassGuard_Mac_App_v0.5.0.pkg` and `ClassGuard_MDM_Profile_v0.5.0-1.mobileconfig`. The last number of the profile goes up when its settings change, and the profile shows it in your MDM and in the Mac's list of profiles.
- **Device Fleet > Mac App** says when the profile has changed and needs to be downloaded again.
- **The setup screen on Macs is a checklist.** It shows everything the school asks for, such as Screen Recording and Location. Each one gets a green check mark when it's on, or has a button that opens the right setting. It gives numbered steps for the one to do now, and keeps them beside System Settings while that's open. ClassGuard's menu in the menu bar shows the same. Needs version 0.5.0 of the app.
- **Updating the Mac app leaves the website filter alone** unless the filter itself changed. Then the new one waits until after school hours, when nobody is using the Mac. ClassGuard never restarts a Mac. If macOS wants a restart to finish, **Device Fleet > Mac App** shows which Macs are waiting and since when.
- **The shared staff unlock code is gone**, and so is its button on the setup screen. Tech staff press Control-Option-Command-U there and type their own code to pause setup for an hour.
- **The setup screen on Macs is harder to get around.** Force Quit is off while it covers the screen, and a Mac that starts without internet now also asks for Location. Needs version 0.5.0 of the app.

### Fixed

- **Test URL** on the Policies page now also checks the blocklists. It said that sites on them were allowed.
- **Unlocking a student whose Chrome was offline** now works as soon as it's back online. It stayed locked until someone clicked **Unlock** again.

### Upgrade notes

- To filter websites in every app, turn it on first, then download the Mac profile again and push it with your MDM.
- Ask teachers and tech staff to make their override code. In Chrome it needs version 0.0.34 of the extension, which is included. The shared staff unlock code no longer works, and Macs with an older app have no code at all until they update.
- If you use the Location setup screen, download the Mac profile again and push it with your MDM.
- These need version 0.5.0 of the Mac app, which is included. Macs that keep the app up to date install it by themselves. App use is then recorded all the time, unless you choose something else first.
- Dry Run Mode and Passive Mode turn off the site filter and the Chrome-only switch while they're on, except for students in Passive Mode's test classes. Locks and app blocks that a teacher started stay. What the site filter would have blocked is listed under **Passive Mode**, as **Mac apps**.
- Staff are never locked, and none of the teacher controls apply to their Macs.
- Migrations 154 and 156 add the tables and settings; 155, 159 and 168 update the help articles, and 155 adds two, for Mac App Use and Staff Override Codes.
- App use, locks and app blocks aren't in configuration backups.

---

## [0.46.2] - 2027-01-01

### Fixed

- **Website lists that could no longer be downloaded.** Both Hagezi category lists and the two OISD blocklists have new addresses. Three lists are turned off: Shallalist closed, URLhaus now needs a personal key, and OpenPhish allows personal use only. Phishing Army takes their place, next to Hagezi's threat list. Websites already imported stay, and a list whose address you changed is left alone.
- **Sync now** beside one category list did nothing.
- A download with no websites in it counts as failed instead of as a successful sync.
- Zabbix: an alert about a list or sync says which one, and a list that was never downloaded alerts too. "ClassGuard was updated" clears after an hour instead of a day. An alert about something that is gone closes by itself. One failed read no longer makes servers and syncs look gone.

### Added

- **Categories ▸ Sources** shows why and when a list last failed. ClassGuard tries it again every night instead of a week later.
- Zabbix dashboard: what would have been blocked in Passive Mode or Dry Run Mode, for DNS queries and for sites.

### Changed

- Zabbix dashboard: numbers have thousands separators, states say On, Running or Working instead of "Yes (1)", and the DHCP server shows "Not used" when no subnets are set up. Passive Mode is blue, not a warning. Graphs have short labels, and **Open problems** lists only what is open now. Download and import the template again to get this.

---

## [0.46.1] - 2027-01-01

### Changed

- Routine package updates for the dashboard (Recharts, React Query, Vite and Tailwind) and the Chrome extension's build (webpack). Nothing looks or works differently, and the extension's version stays 0.0.33.

### Removed

- `dotenv-webpack` from the Chrome extension's build. Nothing used it.

---

## [0.46.0] - 2027-01-01

### Added

- **Integrations ▸ Zabbix** can make a token for you with **Generate**, and has **Show** and **Copy** buttons. Only people who can change settings see the token.
- The page says whether Zabbix is connected, when it last read ClassGuard, and whether a request was turned away for a wrong token.

### Changed

- **One way to set up Zabbix.** The page now has one template and one set of steps. The Zabbix server address, used only for the optional agent, moved to a section you can open.
- The template download needs the **Integrations** permission instead of the token in its link.

### Fixed

- Zabbix showed no data and no error when its address led to a web page instead of ClassGuard's totals. It now shows an error that says what to check. Download and import the template again to get this.
- A browser could fill a saved password into the token field.

### Removed

- The per-server Zabbix hosts file, the separate Zabbix 8.0 dashboard file and `create-dashboard.py`. The system template has its own dashboard. Hosts you already made keep working, and you can delete them once the new one shows data.

---

## [0.45.1] - 2027-01-01

### Security

- The Chrome extension is built without `html-webpack-plugin`, which brought in a package with known security problems and no fix. It was only used while building, never on devices. The extension works the same, so its version stays 0.0.33.
- Updated two other packages with known problems in the server, the site and the extension build.

---

## [0.45.0] - 2026-12-31

### Added

- **Go back after an update.** ClassGuard now saves a restore point before every update: the installed version and a full copy of the database, activity history included. Under **Backup & Restore**, a super admin can go back to one if an update causes trouble. The last three automatic ones are kept.
- **Make one now** saves a restore point at any time, with an optional note. These stay until you delete them.
- Going back saves the current state first, so it can be undone. If a step fails, or the server restarts halfway, ClassGuard puts back what was there before.
- A standby server switches to the same version by itself, also if it was off at the time.
- When the site doesn't load after an update, the same can be done on the server: `sudo bash infrastructure/restore-points/restore-points.sh`. See section 8 of `DEPLOYMENT.md`.
- Permission "Restore points": view, make and delete. Admins get it with the update. Going back stays with super admins, because it also brings back the accounts, roles and passwords of that time.
- Passive Mode or Dry Run Mode stays on or off as it is when you go back, so blocking doesn't start by surprise.
- Zabbix gets the number and age of restore points, and alerts when making one or going back fails.
- **System Updates** now says why an update failed.

### Changed

- An update stops before it changes anything if the restore point can't be made, for example when the disk is full.
- Only one update, backup or restore can run on a server at a time.

### Upgrade notes

- The first restore point is made during the update to this version. Keep free disk space of about half the size of the database plus 2 GB.
- Restore points stay in `/var/backups/classguard/restore-points` on the primary server and hold student data unencrypted, readable by root only. They don't replace the encrypted backups, which are the ones to keep somewhere else.
- Versions before 0.42 don't have Passive Mode. If you go back to one while it's on, blocking starts for everyone.
- If you use the Zabbix template, download and import it again.
- Migrations 165 and 166 add the table for the page's requests and the help text.

---

## [0.44.0] - 2026-12-31

### Added

- **School time zone**, under Settings on the new Time Zone tab. Bell Schedule, Filter Bypass Alerts and Backup & Restore show it too, and the setup wizard asks for it.

### Fixed

- Lessons that start with the bell schedule, Device activity under Staff Analytics, Filter Bypass active hours and scheduled backups followed the server's clock (UTC), so they were hours off. They now follow the school's time zone.
- Nightly updates run at night in the school's time zone.
- Dates and times in PDF reports are the school's. A report from one day to another now includes the whole last day.
- The setup wizard couldn't save anything, so a new server couldn't get past it.

### Upgrade notes

- **Choose your time zone after the update,** under Settings > Time Zone. Until then, times stay as they were.
- If you set a backup time or active hours with the server's clock in mind, set them to school time.

---

## [0.43.0] - 2026-12-29

### Added

- **One Zabbix template for the whole system.** "ClassGuard system by HTTP" covers DNS queries and blocks, blocklist sizes, sites waiting for review, DHCP leases for each subnet, RADIUS, network devices, VPN, internet and time servers, every ClassGuard server, the shared address, syncs, backups, storage, the web certificate and security findings. It finds servers, DHCP subnets and syncs by itself.
- It has its own four-page dashboard, and alerts for things that are broken: a server offline, a failover, the shared address held by no server or by two, a nearly full DHCP pool, a failing sync, an overdue backup and others.
- `/metrics/system`, which the template reads with one request a minute. It gives counts, ages and on/off values, never student names or browsing history.
- A test that fails when a new feature is neither monitored nor listed as not worth monitoring, or when the template in the repository is out of date.

### Changed

- **Integrations ▸ Zabbix** starts with this template. The per-server hosts and the agent template still work the same.

### Upgrade notes

- To use it, download the template from **Integrations ▸ Zabbix**, import it in Zabbix 7.0 or later, add it to one host and set the metrics token. The steps are on that page. It is also in the repository at `infrastructure/zabbix/templates/classguard_system_by_http.yaml`.
- If you also use the per-server hosts or the agent template, some problems, such as a full disk, will alert twice. Turn off the triggers you don't want.
- DHCP and backup numbers come from the server that answers, so they stop while a standby server holds the shared address.
- `/metrics/system` needs the same metrics token as `/metrics`. There are no new pages, so no new permissions: the Integrations permission covers the settings.
- No migration.

---

## [0.42.2] - 2026-12-29

### Added

- **New Help Center articles** for Filter Groups, DHCPv6, ClassPulse, Infosec IQ, Device Fleet and Dry Run Mode.
- **Device Fleet** is now a category in the Help Center and the wiki, like in the menu.

### Changed

- **Full names instead of abbreviations.** In the menu, "Network Infra" is now **Network Infrastructure**, "DNS Stats" is **DNS Statistics** and "HA Cluster" is **High Availability**. Shortened words such as "Auth", "Config", "Avg", "Max", "Cert", "Src" and "Del" are spelled out on the pages too, and on the Roles & Permissions page. What each role allows hasn't changed.
- **Help Center articles brought up to date.** 40 articles were compared with how ClassGuard works today and rewritten or corrected in plainer words. Technical terms such as DNS and DHCP are explained where an article introduces them.

### Removed

- The IPv6 article, which described a page that no longer exists.

### Upgrade notes

- Articles your school edited keep your text.

---

## [0.42.1] - 2026-12-29

### Changed

- **The site loads the new version by itself after an update**, once every server is done, on any open page that shows the update progress bar. It reloads once per update.
- A page someone has clicked or typed on isn't reloaded, so unsaved work isn't lost. The new version loads when they open another page, or right away with **Reload now**.

### Upgrade notes

- The update to this version still needs a manual reload. Automatic reloads start with the update after it.

## [0.42.0] - 2026-12-29

### Added

- **Passive Mode**, under **Policies & Safety**. ClassGuard runs beside another filter, such as GoGuardian, and records what it would have blocked without blocking it. It has no end date: it stays on through restarts and updates, on every server, until a super admin turns it off.
- **Test classes:** students in the classes you choose get real blocking while everyone else stays passive, for testing or for moving over a few classes at a time. It follows the student in Chrome, all day. On the network it works while they're signed in to Chrome with the extension.
- **What would be blocked:** a list of sites with the reason, how often students tried them, how often they opened, and whether they'd be blocked everywhere or only on the school network. No student names are kept. You can download it as a CSV file.
- **Compare with another filter:** choose its export of blocked websites, and see which sites only it blocks, which only ClassGuard would block, and which both do. The file isn't saved.
- **New permissions:** "Passive Mode results" (View and Delete), and "Passive Mode test classes" (Edit), which only super admins have until you add it to a role. Turning Passive Mode on or off stays with super admins.
- DNS Logs can be filtered to what would have been blocked.

### Changed

- During Dry Run Mode and Passive Mode, a site name that doesn't exist now gets the normal "not found" answer instead of the block page.
- If Redis stops answering during Dry Run Mode or Passive Mode, ClassGuard keeps letting websites through instead of blocking everything.
- Restoring a configuration backup no longer turns Dry Run Mode or Passive Mode on or off.

### Upgrade notes

- Passive Mode is off after this update. While it's on, safe search, YouTube limits, the Google account limit and picture blurring from ClassGuard are off too, so your other filter has to cover them.
- Lessons, Penalty Box and lockdown tests still work, because a person starts them.
- It needs Chrome extension 0.0.33 to count sites that another filter stops before they open. Until a device has it, only pages that opened are counted.
- YouTube videos, blurred pictures and searches aren't counted in the results.
- Migration 157 adds the results, kept for 400 days and not included in configuration backups, and the test classes. 158 adds the help article.

---

## [0.41.0] - 2026-12-29

### Added

- **Unblurred Pictures**, a page under Policies & Safety. Choose a class, a group or a student who should see pictures ClassGuard would blur, such as anatomy photos for a medical class, on one site or on every site. Everyone else keeps the blurring, and blocked sites stay blocked. An exception for a class stops when the class ends.
- **Students can ask for a site's pictures.** A note appears in the corner of a page where a picture was blurred, unless requests are off or limited to staff.
- **Teachers can ask for their class**, from **Blurred pictures** on the class page, and see there what is allowed and what is waiting.
- These requests arrive in **Unblock Requests**. The person approving chooses whether the student, the whole class or someone else sees the pictures.
- Permission "Unblurred Pictures". Admins get it with the update. Teachers don't have it, so they can ask but not approve.

### Upgrade notes

- It needs Chrome extension 0.0.32. With an older extension, pictures stay blurred for everyone.
- In screenshots, ClassGuard still covers the pictures on sites it unblurred for someone.

---

## [0.40.0] - 2026-12-29

### Added

- **Pornographic pictures are blurred on any website.** The Chrome extension checks larger pictures and video covers as they come on screen, and blurs the ones that look like pornography. It applies to students whose policy blocks Adult Content.
- **Any site with a blurred picture goes to Site Review**, even if it already has a category. The list shows how many pictures were blurred, the strongest match and the first page. The site isn't blocked until someone decides.
- A switch and a strictness setting (Careful, Balanced or Strict) for blurring, separate from the unknown website check.
- **Allow and stop blurring**, for a site where ordinary pictures are blurred.

### Changed

- Before ClassGuard saves a screenshot, it covers larger pictures on the page that haven't been checked. Sites with a blurred picture never get a Site Review screenshot.
- Allowing a site in Site Review no longer removes a category someone gave it by hand, unless that category was what blocked it.

### Upgrade notes

- Blurring is on, set to Balanced, after this update. Change it under **Site Review**.
- Dry Run Mode turns blurring off, and adds nothing to Site Review, while it's on.
- Pictures are checked on the student's device and never leave it. No outside service is used. ClassGuard stores only the site, the page address without its query, a count and a score.
- It makes mistakes both ways, so keep SafeSearch and category blocking on. Playing video, animations after their first frame and very small pictures aren't checked, and a picture can show for a moment before it is blurred.
- Search engines and services schools rely on, such as Google, still get blurring but aren't listed in Site Review. Your own domain isn't checked.
- It needs Chrome extension 0.0.31, which is about 5 MB larger. While pictures are being checked it uses roughly 230 MB of memory, and it frees that after five minutes without any.
- The existing "Site Review" permission covers this: View shows the list, and Edit makes decisions and changes the settings. The first page also needs "Screenshots".
- Migration 152 adds the picture details; 153 updates the help article.

---

## [0.39.1] - 2026-12-29

### Fixed

- **Dry Run Mode now also stops blocking in students' Chrome.** Before, it only stopped blocking on the school network, although its page said all filtering was bypassed. Policy block rules for sites, web addresses, videos and direct-IP browsing are now off in Chrome too while it's on. Lessons, Penalty Box and lockdown tests still apply in Chrome, and the page now says so.
- With more than one server, Dry Run Mode now applies on all of them within 15 seconds, not only the one where it was switched on.
- **Import Website List said a staff policy works in Chrome. It doesn't:** only student accounts get a policy there, and staff are filtered only by the DNS Network Policy. The page now says so, and marks policies that reach no student accounts.

### Upgrade notes

- Migration 149 updates the Import Website List help article.

---

## [0.39.0] - 2026-12-29

### Added

- **Import Website List now has a separate step for what's really blocked.** First you categorize the sites, then you choose **Block** or **Don't block** for each policy, by category or for a single site. A site can be blocked for students and stay open for staff. The last step shows what each policy will block, and nothing is saved or blocked until you confirm. **Undo** puts back the policy rules too.
- **Five new categories:** Unblocked Games, Homework Answers, Music & Soundboards, Images & Memes, and Fun & Entertainment. None is blocked until a policy blocks it.
- **Add your own categories**, from the import or on the **Categories** page.
- In the import, click a site to open it in a new tab. The actions for ticked sites stay on screen while you scroll.
- **An unfinished import is kept in your browser** for 14 days, so a reload or a closed tab doesn't lose your place.

### Changed

- In the import, "Accept" is now **Use this category**, and "Leave out" is now **Skip this site**.
- Sites you categorized by hand are now also blocked in Chrome when the person's policy blocks their category. Before, categories were only blocked on the school network, by the DNS Network Policy.

### Fixed

- **Block** rules for single sites in the DNS Network Policy and in subnet policies are now enforced on the network. Before, only the Chrome extension followed them, although the policy editor and simulator said otherwise.

### Upgrade notes

- Before updating, look at the **Block** rules in your DNS Network Policy and any subnet policies. They start applying to every device those policies cover, staff included.
- Game mirrors are now suggested as **Unblocked Games** instead of Gaming. If a policy blocks Gaming, consider blocking Unblocked Games as well. Sites you already categorized don't move.
- Choosing what's blocked needs the "Policies" (Edit) permission as well as "Import website lists". Adding a category needs "Categories" (Edit).
- Migrations 146 to 148 add the undo record for policy rules, the categories and the help text.

---

## [0.38.0] - 2026-12-29

### Added

- **Only allow school Google accounts.** A new switch in each policy, under **Safety Options > Google Accounts**, with the list of domains your school uses. While it's on, students can't use a personal account, or another school's, on Gmail, Drive, Classroom and Google's other sites. ClassGuard suggests the domains it already knows, and a student's own school domain always works. Off by default.

### Upgrade notes

- Staff aren't affected: they can keep adding accounts inside their school Chrome profile.
- The Chrome extension (0.0.30) enforces this wherever it runs. Guest windows, incognito, extra Chrome profiles and accounts added to a Chromebook itself have to be turned off in Google Admin. The **Policies** help article lists the steps.
- The existing **Policies** permission covers the new switch: View shows it, Edit changes it.
- Migration 150 adds the setting; 151 updates the Policies help article.

---

## [0.37.0] - 2026-12-29

### Added

- **AI Chats**, under **Policies & Safety**. In school-managed Chrome, ClassGuard can record what students and staff type into ChatGPT, Gemini, Claude, Google AI Mode, Microsoft Copilot and Grok. For ChatGPT, Gemini and Claude it records the replies too. **Recording is off until you turn it on**, separately for students and staff.
- Chats are checked against fixed words and phrases on your own server. Self-harm, threats, weapons and abuse are urgent: reviewers see a banner and get an email right away. Sexual content, drugs, hate speech, bullying, getting around the filter and private information wait in a review list, with a reminder each morning.
- Reviewers can mark a chat as no concern, follow up or resolved, and leave a note.
- Chats are encrypted in the database and deleted automatically: ordinary ones after 30 days, flagged ones a year after they're resolved. You can change both.
- Every chat that is opened is recorded in **Device View Audit**, and nobody can open their own.
- **New permissions**: "AI chats: students", "AI chats: staff" and "AI chat recording".

### Fixed

- The AI Classifier page said no student data leaves the server. That was wrong with Claude or OpenAI set up: ClassGuard also sends those providers the student screenshots taken because of a flagged keyword or a blocked page. The page and its help article now say so. What is sent hasn't changed.

### Upgrade notes

- Before turning recording on, make sure students, families and staff have been told. ClassGuard asks you to confirm it and keeps a record of who did.
- The new permissions are sensitive, so only super admins have them until you add them to a role.
- Chrome extension 0.0.29 is needed. Chromebooks and managed browsers update by themselves, usually within a few hours.
- Alert emails need the mail server set up under **Settings**.
- Changing `JWT_SECRET` makes chats recorded before the change unreadable.
- Migration 142 adds the chat tables; 143 adds a help article and updates two.

---

## [0.36.0] - 2026-12-29

### Added

- **Bad websites nobody has categorized are now blocked automatically.** When a student opens an unknown site, ClassGuard looks at its address, its home page, the wording on the page and the sites it links to. Strong evidence for a category the student's policy blocks closes the page right away and blocks the site for everyone whose filtering blocks that category.
- **Site Review**, under **Policies & Safety**. When the evidence isn't strong enough, ClassGuard takes a screenshot of the student's browser and lists the site there with the reasons, for you to block or allow. The menu shows how many are waiting. Every automatic block can be undone there too.
- A setting for how strict the check is (Careful, Balanced or Strict), or to turn it off.
- **New permission, "Site Review".** View shows the list, and Edit makes decisions and changes the settings. The student's name and screenshot also need "Screenshots".

### Changed

- An unknown site no longer gets a screenshot on every visit, only one when it needs review.

### Fixed

- Opening three unknown sites in a day no longer raises an urgent safety alert.

### Upgrade notes

- The check is on, set to Balanced, after this update. Change it under **Site Review**.
- It needs Chrome extension 0.0.28, which rolls out through the normal extension auto-update.
- The home page check uses your server's own internet connection. No outside lookup service or AI is used, and the page's text never leaves the student's device.
- Super admins and the built-in Admin role get the new permission. Extra roles need it ticked under **Roles & Permissions**.
- Decisions made in Site Review aren't in configuration backups, except that sites you block there keep their category.
- Migration 140 adds the review list; 141 adds a help article.

---

## [0.35.0] - 2026-12-29

### Added

- **Your own account types.** On **Users**, click **Account types** to add names such as "Paraprofessional" or "Substitute" beside the built-in Student, Staff, Teacher, Admin and Super Admin. For each one you choose whether ClassGuard treats its people as staff, teachers or students. You can assign them to a person, filter the Users list by them, and rename or delete them.
- **Staff and your own types in the Google OU rules.** Under **Integrations > Google Workspace**, an OU can now give its accounts the **Staff** type or one of yours. Before, only student, teacher and admin were offered.

### Upgrade notes

- How a type is treated can't change after it's added, so an edit can never turn students into staff by accident. Deleting a type leaves its people with the built-in type it was based on.
- New permission: **Account types** (View, Edit, Delete). The built-in Admin role gets it automatically; add it to extra roles yourself. Giving someone a type still takes a super admin.
- Migration 129 adds the `account_types` table; 130 updates the Users and Roles & Permissions help articles.

---

## [0.34.0] - 2026-12-29

### Added

- **Choose by Google OU whose screens can be locked.** Under **Integrations > Google Workspace > Rules by OU** (was **Role Mapping by OU**), each OU has a **Lock screens** choice. **Never** stops screen locks, Penalty Box, lockdown tests and the Mac setup screen for accounts in that OU. The most specific OU decides, and staff accounts are never locked whatever is chosen.
- **Staff can't be locked out of their own Mac.** The Mac setup screen never covers a Mac that Mosyle or Snipe-IT assigns to a staff account. For any other Mac, use **Never cover** in the list under **Device Fleet > Mac App**.
- **Also cover Macs while an administrator is signed in**, for schools whose students have administrator accounts on their Macs. Off by default.

### Fixed

- Screen locks, ClassPulse locks, **Penalty Box** and lockdown tests could be used on a staff account, including your own. They now only work on students.
- Cleared a code scanning alert in the Wi-Fi certificate tests. Nothing on servers or devices changes.

### Upgrade notes

- Migration 128 adds the settings, ends any Penalty Box entry or lockdown test that is active on a staff account, and updates the Mac App help article. The existing **Mac App** permission covers the new Mac settings. **Rules by OU** stays with super admins.

---

## [0.33.0] - 2026-12-29

### Added

- **Find lost Macs.** **Lost Mode** has a new **Macs** tab. Mark a Mac lost and it reports where it is about every 5 minutes, until you mark it found. Needs version 0.4.0 of the Mac app.
- **Choose when Macs report.** Under **Device Fleet > Mac App**, pick **Only when marked lost** (the default) or **All the time**. "All the time" warns about the law and needs someone to confirm that it follows policy and that families were told. ClassGuard records who and when.
- **Cover the screen until Location is on**, a second switch for the Mac setup screen. Off by default.
- **The setup screen skips administrators of a Mac**, from version 0.4.0 of the app, so nobody locks themselves out of their own Mac.
- **Privacy limits.** Locations nobody asked for are thrown away, a Mac that isn't lost never has more than its latest place saved, and a lost Mac's places are erased 30 days after it's found. Each Mac's page lists who looked, and the Mac's own menu says when the school can see where it is.
- **New permissions:** **Lost Macs** (View, Edit, Delete) and **Choose when Macs report location**. Super admins have them. Tick them under **Roles & Permissions** for anyone else who needs them.

### Upgrade notes

- Migrations 125 and 127 add the location tables and update the Lost Mode and Mac App help articles.

---

## [0.32.1] - 2026-12-29

### Fixed

- **Import Website List** now asks which column has the websites when it can't tell, instead of refusing the file. You can also choose which row holds the column names, and rows above the first website are no longer skipped without notice. The help article explains the column step (migration 126).

---

## [0.32.0] - 2026-12-29

### Added

- **Import Website List**, under **Policies & Safety**. Upload any CSV with a column of websites, such as a blocked sites report from another filter, and a four-step wizard turns it into categories your policies can use. It suggests a category for each site from ClassGuard's lists, the address, and, if you ask it to, the site's own home page.
- Sites that are probably only partly blocked (such as google.com), your own domain, allowed sites and shared hosts are left out unless you pick a category for them.
- The last step shows which policies will block what you're importing, and every import can be undone.
- **New permission, "Import website lists".** View shows past imports, Edit imports, and Delete undoes one.

### Changed

- Configuration backups now include the site categories you set by hand or imported.

### Fixed

- Removing a manual category now puts the site's category from the downloaded lists back right away, if it still has one.
- A weekly list sync no longer relabels a manual category as coming from the list.

### Upgrade notes

- Imported categories stay on your own server. No sites are categorized until someone imports a list.
- Super admins and the built-in Admin role get the new permission. Extra roles need it ticked under **Roles & Permissions**.
- Backups made with this version can't be restored on an older one. Older backups still restore.
- Migration 123 adds the import history; 124 adds a help article and updates Categories.

---

## [0.31.0] - 2026-12-29

### Added

- **Live update progress.** While an update runs, a bar at the top of every page shows how far each server is. It stays while ClassGuard restarts, reconnects by itself, and offers a reload when the update is done. **System Updates** shows each server's current step and time.
- The update history on **System Updates** now has pages, and shows when each update finished.

### Upgrade notes

- The update to this version still runs without step-by-step progress. It starts with the next one.
- Anyone who can view **HA Cluster & System Updates** sees the progress. There are no new permissions to assign.
- Migration 119 adds progress columns to `update_schedule`; 120 updates the System Updates help article.

---

## [0.30.0] - 2026-12-29

### Added

- **Make a class by hand.** **My Classes** has a **+ New class** button, and a class's page has **+ Add students**. Paste email addresses or rows from a spreadsheet, and ClassGuard tells you which students were added and which addresses it couldn't add. **Remove** takes a student out of the class without deleting the account.

### Upgrade notes

- The buttons need the existing **All classes** permission with Edit, which super admins have. People with it can now also look up staff and students by name when picking a teacher.
- Migration 121 updates the My Classes and Roster Sync help articles.

---

## [0.29.0] - 2026-12-29

### Added

- **The Mac app updates itself** (app version 0.3.0). After you update your server, each Mac installs the matching app by itself, usually within an hour of being online, with no administrator needed. Turn it off with **Keep the app up to date** under **Device Fleet > Mac App**.
  - A Mac only installs a package signed by the same Apple developer as its current copy, and never an older version.
  - If a new version doesn't start, the Mac puts the earlier one back. The Mac App page shows which updates failed and why.
- The Mac app is now notarized by Apple, and signed with certificates that last until January 2028.

### Upgrade notes

- Macs with app version 0.2.0 need 0.3.0 installed once, by MDM or by hand. Download the profile again too: it now also keeps students from turning the updater off.
- Migration 118 adds the update setting and updates the Mac App help article. The existing **Mac App** permission covers it.

---

## [0.28.1] - 2026-12-29

### Changed

- The sign-in list on the **RADIUS / NAC** overview now shows the date as well as the time, and is called **Recent Authenticated Activity**.

### Fixed

- **Change shared secret** also replaced the secret of any other RADIUS server that someone had added to the UniFi profile named "ClassGuard". It now only changes entries that point at ClassGuard's own addresses. If you used it in 0.27.0 or 0.28.0 and that profile lists another server, enter that server's secret again in UniFi.

---

## [0.28.0] - 2026-12-29

### Added

- **See which server holds the shared address.** **HA Cluster** now has a Shared Address list with every server in the cluster, however many there are. It shows who holds the address right now and whether each server uses the saved VRRP settings and password. The password itself is never shown or sent between servers.
- Warnings when more than one server holds the address, when none does, when a server's settings or password differ from the saved ones, and when keepalived isn't running on a server.
- It also works from a standby server while the primary is down.

### Upgrade notes

- Servers on an older version show "Needs a ClassGuard update to report this" until they're updated.
- Anyone who can view **HA Cluster & System Updates** can see the list. There are no new permissions to assign.
- Migration 117 updates the HA Cluster help article.

---

## [0.27.0] - 2026-12-29

### Added

- **Change the shared secret of all NAS clients at once.** Use **RADIUS / NAC > NAS Clients > Change shared secret** instead of editing each access point and switch. For UniFi, it also updates the RADIUS profile on the controller, and if the controller refuses, nothing is changed on either side. Other equipment still needs the new secret entered on it.
- **New permission, "Change NAS secrets in bulk".** Super admins have it. Tick it under **Roles & Permissions** for anyone else who needs it.

### Fixed

- The NAS client form lost its place after every character typed.

### Upgrade notes

- Migration 116 updates the RADIUS / NAC help article.

---

## [0.26.1] - 2026-12-29

### Added

- **Clear a test account's activity.** `clear-test-account.js` deletes the browser history, DNS log entries, screenshots, alerts and device registrations that a test student left behind. It only counts them until you add `--yes`. Run it on the server: `docker compose exec api node src/scripts/clear-test-account.js <email>`.
- Restore steps for a new server and for a full database dump, in section 8 of `DEPLOYMENT.md`. The old database steps gave errors and could lose DNS log entries.

### Fixed

- **Backups left out some settings**, and a restore didn't mention it. Schools, API tokens, VPN profiles, DHCP options, IPv6 DHCP, phone changes and ClassPulse lessons are now included. Make a new backup after updating.
- Restoring a backup could stop with a "json" error.
- A backup from an older version can be restored after a later version removes a column.
- **Zabbix 8.0 refused the agent template.** It now imports.
- The graphs on the Zabbix dashboard were empty, and its numbers had needless decimals. Download and import the dashboard again, or run `create-dashboard.py` again on Zabbix 7.

### Upgrade notes

- Migration 115 updates the Backup & Restore help article. There are no new permissions.

---

## [0.26.0] - 2026-12-29

### Added

- **Certificate Wi-Fi sign-in for school devices.** Managed Macs and iPads can join Wi-Fi with their own certificate instead of a password. Set it up under **RADIUS / NAC > Certificates**, which also makes the profile to add to your MDM. Only devices approved in Devices / NAC can connect, and blocking a device there stops its certificate from working. It's off until you turn it on. Google sign-in and MAC address sign-in haven't changed.

### Fixed

- **Devices couldn't get VPN certificates.** The enrollment address shown on the VPN page always answered "not found".
- A person's second device, or a device that had been wiped, was refused a VPN certificate until the first one was about to expire.
- Creating or replacing the VPN certificate authority, or turning enrollment off, now takes effect within 30 seconds instead of after a restart.
- A Wi-Fi sign-in name that looked like a MAC address was treated as a device's address.

### Upgrade notes

- Migration 114 adds the certificate settings and updates the RADIUS / NAC help article.

---

## [0.25.0] - 2026-12-29

### Added

- **View, edit and delete permissions for every area.** Roles used to be all-or-nothing for each area, and several areas couldn't be limited at all. Classroom tools, Device Fleet, Dashboard, Screen Time and Filter Groups now have their own permissions too.
- **Several roles per person.** Roles add together: a person gets everything any of their roles allows, and one role never limits another. Teachers can have extra roles as well.
- **Staff account type** for people who should have only the extra roles you give them.
- A new role can start as a copy of another one.
- Changes to roles, and to who has them, are recorded in the audit log.
- **New features get their permissions in the same release.** An automated check fails when an API route or page has none. On update, new permissions go to the built-in Admin and Teacher roles; sensitive ones are left for a super admin to tick.

### Changed

- The menu, pages and Dashboard show only what a person's roles allow. A page they can see but not change says **View only**.
- Role changes apply right away instead of at the next sign-in, and deactivated accounts lose access at once.
- Someone who can see Settings but not edit them no longer sees saved passwords and keys.

### Fixed

- **Several access checks were too loose.** Teachers could follow live activity in, and update screenshots from, classes that weren't theirs. Server and cluster endpoints are stricter too.
- The Teacher role's permissions had no effect.

### Upgrade notes

- Migrations 112 and 113 add several roles per person and update the help articles. Existing roles are converted and keep every action in the areas they had. Admins with a custom role become **Staff** with that role as an extra role, which is the same access as before.
- Admins who were set by directory sync and had no role linked used to have every permission. They now follow the **Admin** role, so check that it includes everything they need.
- This release includes security fixes, so install it soon. As a precaution, replace the server's secrets afterwards: the RADIUS client secrets, the VRRP password if you use one, `INTERNAL_SECRET` and the TLS certificate.

---

## [0.24.1] - 2026-12-28

### Added

- **Every new version now gets a GitHub release and an updated wiki automatically** when it's merged. The release notes are that version's section of this changelog.

### Changed

- **Help articles**: RADIUS / NAC explains disconnecting devices, and Dashboard explains the new menu. Blocklists, Backup & Restore, HA Cluster, Lockdown Tests, My Classes and Penalty Box now have the fuller text from the wiki on every server, and My Filters and Phone Directory are included. Articles your school has edited are left as they are.
- **Contributing guide**: a change now sets its version number and changelog section in the same pull request.

### Upgrade notes

- Migration 111 updates the help articles.

---

## [0.24.0] - 2026-12-28

### Changed

- **Device Fleet is now a category in the Admin menu**, like DNS & Network, with all its pages: Overview, All Devices, Chromebooks, Apple Devices, Mac App, Cross-System Sync, Offline Devices, and Lifecycle & Warranty. Page addresses and permissions haven't changed.

### Removed

- The **Device Fleet** choice in the dropdown at the top of the menu, since its pages are now under **Admin**. Browsers that had it selected open the Admin menu.

---

## [0.23.0] - 2026-12-28

### Added

- **Update now** (System -> System Updates), next to scheduling. It asks you to confirm, then every active server starts within about a minute. An update that's already scheduled but hasn't started can be started early the same way.

### Fixed

- After an update finishes, the System Updates page checks the version again instead of still offering the update that was just installed.

---

## [0.22.0] - 2026-12-28

### Added

- **Flyout menu.** The left side now shows only the categories (Overview, Policies & Safety, DNS & Network, System). Click one and its pages open in a panel beside it, so there's no long list to scroll.
  - The icon to the right of the **Live** status switches between the flyout menu and the previous full list. The choice is remembered in each browser.
  - Admins start with the flyout menu. Teachers start with the full list, which is short enough not to scroll, and can switch too.
  - A category shows the number of waiting unblock requests, so it stays visible while the panel is closed.

---

## [0.21.0] - 2026-12-28

### Added

- **Disconnect a device from the network** (RADIUS / NAC -> Sessions, a new tab listing the devices connected now). Ending a session used to only mark it ended in ClassGuard while the device stayed connected. It now tells the network equipment to drop the device, and the session is only marked ended once that's confirmed. (#164)
  - UniFi Wi-Fi goes through the UniFi controller. Everything else, and UniFi if the controller can't do it, gets a standard RADIUS Disconnect-Request, signed with the NAS client's shared secret.
  - If the equipment refuses or doesn't answer, the page says why, and offers to remove a leftover session from the list without disconnecting anything.
  - NAS clients have a **Disconnect port** (3799 by default).

### Fixed

- **Editing a NAS client always failed** with a database error, so changes to its name, VLAN or secret were never saved.

### Security

- **Updated `node-forge` to 1.5.0**, which fixes several security advisories in certificate handling. ClassGuard uses it to create its VPN certificate authority; existing certificates keep working.

### Upgrade notes

- Migration 108 adds the disconnect port to `radius_nas`. Disconnecting UniFi devices needs the controller account in Integrations to have Full Management of the Network app. Other vendors need RADIUS disconnect (CoA / dynamic authorization) turned on and this server allowed to send it.

---

## [0.20.0] - 2026-12-24

### Changed

- **System Updates has its own page** (System -> System Updates). Checking for a new version, scheduling it and the update history used to sit in the middle of the HA Cluster page, which now covers only the cluster itself. Updates work the same way as before. Admins with a custom role that includes HA Cluster see both pages.
- **Help articles**: a new one for System Updates, and the HA Cluster one points to it. Articles your school has edited are left as they are.

---

## [0.19.0] - 2026-12-23

### Added

- **Schools** (groundwork for In-School Suspension roles and SCORM sharing): ClassGuard now knows the district's schools and which school(s) each user and class belongs to.
  - **Roster Sync → Schools** lists the schools with their student, staff and class counts, and suggests schools from the Google OU tree: the second level under the OU role-rule prefixes, e.g. `/Students/High School` and `/Employees/High School`. It groups near-identical names ("Early Childhood" / "Early Childhood Center") and flags which ones look like schools. A school can list several OU prefixes; users in those OUs (or below them) belong to it. Schools can be archived and restored.
  - **OneRoster** syncs now import schools (orgs of type school), each user's schools and each class's school. A school already created from the OU suggestions with the same name is adopted rather than duplicated. A school you archive stays archived, and if the OneRoster key can't read schools the rest of the roster still syncs.
  - **Users** have a School column and filter. A user's page shows their schools and where each comes from (Google OU, OneRoster, added by an admin); admins can add schools by hand, e.g. for staff who serve several buildings.
  - **Classes** get a school from OneRoster, from an admin, or worked out automatically: the teacher's school if they have exactly one, otherwise the school most of the class's students belong to. It's shown on the class page.
  - Memberships are recomputed when schools change, after Google and OneRoster syncs, and nightly.
- **Switches for the AI features inside Google Search**, per policy (Policy editor -> Safety Options): Block AI Overviews, Block AI Mode, Block Google Lens. Google Search itself stays on. They're off by default and also apply during lessons.
  - Blocking AI Overviews opens searches in Google's "Web" results view, the only one Google keeps free of them. It shows links only, so quick answers (weather, calculator, definitions) go away as well.
  - Blocking AI Mode turns links to it into normal results; blocking Lens shows a "Google Lens is turned off" page.
- **ClassGuard for Mac** (Fleet -> Mac App), a first version for test Macs. ClassGuard hosts the app, generates an MDM profile and an install script that carry this server's address, and manages the app's settings.
  - It covers the screen until the student turns on Screen Recording, and staff can pause that with an unlock code. Off by default.
  - The page lists each Mac with its signed-in user, permission, versions, and when and from which address it was last online.
  - Screens and app use are not sent to the server yet. Not yet tested on a real Mac. See `mac-app/README.md`.
- **Help articles** for the Mac App and Cross-System Sync, and updated ones for Policies, Roster Sync, Users and Integrations. Articles your school has edited are left as they are.

### Fixed

- **Devices could stay locked after a lesson ended.** While a lesson, penalty box or test lockdown was active, the extension's block-everything rule also blocked its own requests to the ClassGuard server, so it couldn't learn that the restriction was over or changed, and activity reports and screenshots didn't arrive. The extension's own requests are now always allowed; pages the student opens are blocked as before.
- **"Force safe search" was saved but never enforced.** The extension now locks Google (`safe=active`) and Bing (`adlt=strict`) searches to safe search, in every mode. The checkbox no longer mentions YouTube, which is controlled by the YouTube Restricted Mode setting next to it.
- **YouTube Restricted Mode was silently skipped when youtube.com was on an allow list**, including a lesson's allowed sites.

### Security

- **Node 26.15.1 (from 26.10.0) and nginx 1.31.11 (from 1.31.6)** in the container images. Both include security fixes; Node 26 is now a long-term support release.
- **Updated packages with known high and critical security holes** in all four projects (axios, body-parser, cross-spawn, follow-redirects, multer, node-forge, nodemailer, proxy-addr, react-router, vite, ws and others). `crx` is now pinned to 5.0.1, because the extension builder's patch only works on that version.
- **Updated `minimatch`** in the backend and the extension builder, clearing the last four Dependabot alerts (two moderate advisories, GHSA-g3hv-75wg-m249 and GHSA-c859-jr93-m5j4). It arrives through `archiver`, which hasn't moved to the fixed version itself, so `package.json` overrides `readdir-glob` to 4.x.

### Changed

- **Major package updates**: googleapis 191 (Google sync, Classroom and Slides) and dotenv 18 in the backend and extension build. Removed the unused nanoid package from the backend. No settings change.
- **Routine package updates** in all four projects, combining 22 Dependabot pull requests (React 19.3, socket.io 4.8.4, express 5.3 in the DNS engine, pdfkit 0.20 and others). No behavior changes intended.

### Upgrade notes

- The lesson fix needs extension 0.0.26, which rolls out through the normal extension auto-update. A device that's already stuck recovers within about two minutes of getting it.
- Migration 107 adds and updates the help articles.
- Migration 106 adds the Mac app's tables. Macs need the server's domain to have a trusted certificate. Custom roles need the new **Mac App** permission to see the page.
- Migration 105 adds `schools` and `user_schools`, and a school on each class. After updating, open Roster Sync -> Schools and add the suggested schools.
- Migration 104 adds three columns to `policies`. Needs extension 0.0.25, which rolls out through the normal extension auto-update.
- "Force safe search" is checked by default, so **safe search starts being enforced on every policy where it's still checked** as soon as devices get the new extension.
- The extension can't reach Chrome's own Lens and AI Mode buttons (address bar, New Tab page, side panel). Turn those off with the Chrome policies `AIModeSettings` = 1 and `SearchContentSharingSettings` = 1, in Google Admin for Chromebooks or Mosyle for Macs.

---

## [0.18.0] - 2026-12-07

### Changed

- **Fleet cross-sync can now be trusted to keep Snipe-IT complete.** The nightly job (2:30am) refreshes Google Admin devices, Mosyle and Snipe-IT, then:
  - **creates only in-use devices**: ACTIVE in Google Admin (or enrolled in Mosyle) and checked in within the last 60 days (configurable). Disabled, deprovisioned and stale devices are listed in the report, not created. A per-run cap (default 25) stops a run that would create more and flags it instead.
  - **matches the Snipe-IT model from existing assets**: the model most Snipe-IT assets with the same Google/Mosyle model string already use (majority vote), then an exact model-name match. A device whose model can't be matched is reported, never filed under a default model (the "Default model" setting is gone).
  - **fills and corrects Snipe-IT's AUP field** ("Google AUP End Date", configurable) from each Chromebook's own Google Admin date, as "Month YYYY", compared by month and year. Archived Chromebooks are included; assets whose model has no AUP field are left alone. New Chromebooks get the AUP set when they're created.
  - **writes the Snipe-IT asset tag to Google Admin's asset ID when they differ**, replacing old cart labels (Snipe-IT is authoritative; the old value is logged and can be switched to "fill blanks only"). Mosyle tags are still only filled when blank; a different Mosyle tag is listed for review.
- **Cross-Sync page**: health warnings at the top, **Preview** (dry run) and **Run now** (both refresh all sources first), a per-run report (created, AUP filled/corrected, asset IDs written, not created with reasons, needs review, errors), current gaps by category, and settings for the status of new assets, active window, cap, AUP field and the on/off switches.
- **Superadmin email after a nightly run** when it changed something, hit an error, or found something new needing review (replaces the "devices missing from Snipe-IT" email). A monthly digest goes out on the 1st.

### Fixed

- **Archived Snipe-IT assets were invisible** to the sync (Snipe-IT leaves them out of its asset list by default), so their Chromebooks would have been created again as duplicates. They're now synced and count as present; one archived in Snipe-IT but recently active in Google is listed for review. RADIUS and IPAM ignore archived assets (see upgrade notes).
- **Serials on more than one Snipe-IT asset** are skipped and listed instead of being updated at random.
- **Snipe-IT rate limit**: requests are spaced to stay under Snipe-IT's 120/minute and are retried after a 429.
- **The nightly job could silently do nothing**: it skipped everything when Mosyle wasn't configured, never refreshed Google devices itself, and with no default model set it skipped every new device. Each source is now optional, a failed refresh only stops changes from that source, it refuses to run on missing or old Snipe-IT data, and a Google service account without the read/write `admin.directory.device.chromeos` scope is reported once on the page and in the email instead of failing per device. The page also warns when no nightly run has happened in 36 hours (RUN_CRON_JOBS).

### Upgrade notes

- Migration 103 adds `integration_devices.snipe_archived` and report columns on `fleet_sync_log`.
- Snipe-IT assets that were synced before being archived are now marked archived and drop out of RADIUS device auto-provisioning and IPAM linking. Chromebooks among them stay in RADIUS through Google Admin.
- Before the first nightly run, open Fleet -> Cross-Sync, check the settings and health warnings, and run **Preview**.

## [0.17.12] - 2026-09-29

### Security

- **Teachers could restrict, release or re-roster any student**: the Penalty Box restrict/release endpoints and the class add/remove-member endpoints didn't check that the student or class belonged to the teacher (only the UI limited it), so any teacher could restrict or release any student in the district through the API, or add any student to their own class and so gain monitoring of them. Restrict/release now require the student to be on one of the teacher's rosters (admins unchanged), and class membership edits are admin-only (rosters come from Roster Sync; the UI never used them).

### Changed

- **Penalty Box now outranks a Focus class**: a restricted student stays restricted even while one of their classes is in Focus mode, instead of regaining that class's allowed sites. Only a Lockdown Test outranks it. The Filter Simulator's policy chain shows the new order.
- **Bell-schedule auto-started classes start in Monitor only and end at the end of the period**: they previously started in Focus with no allowed sites (blocking all browsing until the teacher noticed) and never ended by themselves. Ending works like End Class (Focus lifted, locked screens unlocked). Classes a teacher starts still run until End Class.

### Fixed

- **"Allow site…" in Penalty Box did nothing**: approving the request only changed its status. Approving a Penalty Box request in Unblock Requests (now tagged **Penalty Box** there), with **Approve** or with **+ Code**, lets that student reach the site until they're released; a later restriction starts clean. The Filter Simulator shows those sites as allowed. Teachers can paste a full URL; it's reduced to the site's domain. The confirmation no longer claims an admin was notified, and server errors (e.g. a duplicate pending request) are shown instead of a generic "Request failed".
- **Class pages never showed a student as Restricted**, so **Release** only appeared on the Penalty Box page: the class API now returns each student's restriction status.
- **Lock / Unlock on a student's card reset after a reload**: the lock state is now remembered server-side (for every lock and unlock, including End Class and ClassPulse), so the card shows the real state.
- **Class History labeled Monitor-only sessions "All blocked"**: they now read "Monitor only".
- **Penalty Box expiry left the old policy cached** and didn't notify the student's device (the UI doesn't set expiries today, so this only affected API use).
- **Phone Directory's Export CSV failed silently**: errors are now shown next to the button.

Includes nodemailer 10 (#301; requires Node 20+, the API image runs Node 26 — verified SMTP transport creation and sendMail). Needs extension 0.0.24 (penalty-box allowed sites), which rolls out through the normal extension auto-update.

## [0.17.11] - 2026-09-29

### Fixed

- **Chromebook Lockdown Test after sleep**: closing the lid (or any idle restart of the extension's service worker) no longer switches off the lock's tab, window and focus protections. They were only attached when a lockdown first started and were missing after a restart. The site blocking kept working throughout.
- **Extension going quiet after sleep**: the extension's periodic policy sync, socket reconnect and tab reporting were set up only at browser startup, so after the service worker restarted they could stay off until the next reboot. They are now registered on every service-worker start.
- **Offline students stuck in a finished Lockdown Test**: a device that can't reach the server now releases the lock itself once the session's end time passes, and falls back to its normal filtering until it reconnects. Previously it kept enforcing the saved lockdown until it came back online.

Needs extension 0.0.23, which rolls out through the normal extension auto-update.

## [0.17.10] - 2026-09-28

### Fixed

- **Chrome extension builds failing since 0.17.5 ("archiver is not a function")**: the extension-builder image ran `npm install` before copying `patches/`, so patch-package never applied the crx shim for archiver 8. It was masked until 0.17.5, when `.dockerignore` stopped `COPY . .` from dragging in the host's already-patched `node_modules`. Every rebuild since then failed and the served `.crx` stayed at 0.0.21, so devices never received 0.0.22. `patches/` is now copied before the install; verified in a fresh image build that the shim is applied and crx packs a valid Cr24 package.

## [0.17.9] - 2026-09-28

### Added

- **Live screen thumbnails on the class view**: a **Show Screens** toggle (remembered per browser) adds a live thumbnail of each student's screen to their card on the Active Lesson page, refreshed every 5s. Click a thumbnail to enlarge it. Thumbnail frames are downscaled by the extension (480px wide), so a whole class stays a few KB per student per frame. This replaces the separate view-only Thumbnails overlay (20s refresh).
- **Enlarged Live View with controls**: the full-size view now refreshes about every 1.5s (was 4s) and has Lock, Unlock, Close Current Tab, Open URL and Message controls, the student's **open tabs** (each closable individually), and their browsing **history for the current class**, refreshed live. The admin device-view page keeps a view-only window.
- **Open tabs / close a specific tab**: every Live View frame now carries the student's open tabs (title and URL), and close-tab requests accept a `tab_id` to close that tab rather than the active one. Needs extension 0.0.22, which rolls out through the normal extension auto-update; until a device updates, the tab list reads "appears once this device's extension updates".

### Fixed

- Closing one Live View of a student no longer cuts off another view of the same student: frame-room joins are reference-counted per browser, sessions reopen automatically if closed elsewhere, and rooms are rejoined after a socket reconnect.

## [0.17.8] - 2026-09-28

### Fixed

- **Admin UI kept running the previous release after a deploy**: `index.html` was served without a `Cache-Control` header, so browsers cached it heuristically and a normal reload kept booting the old hashed bundle until a hard refresh (seen after 0.17.7: the DNS Statistics fix didn't take effect until the page was hard-refreshed). SPA routes now send `Cache-Control: no-cache` — the browser revalidates on every load, a cheap 304 when unchanged. Hashed assets remain `public, immutable` for a year; the DNS block page is unchanged.

## [0.17.7] - 2026-09-28

### Fixed

- **Standby node's DNS applied no content filtering**: each node's DNS engine reads its own local Redis, but the jobs that fill it — the category import, the blocklist sync, and local DNS record edits — only ran on the `RUN_CRON_JOBS` node. A standby's Redis never held the category map (millions of domains) or the local zones, so its DNS resolved blocked-category domains normally and sent names in ClassGuard-hosted zones to the public upstream (wrong answers for internal hosts). Every node now reconciles those caches from its own replicated Postgres 30s after boot and every 10 minutes: local records are rebuilt, the category map is rebuilt when a fingerprint of `domain_categories` changes (a no-op check of ~0.4s otherwise), and any active blocklist source missing from Redis is fetched (a standby skips the stats write its read-only replica can't take, and refreshes its copy on the normal blocklist schedule).
- **Category cache rebuild could fail, and left filtering off while it ran**: the rebuild query's parallel hash join needs more shared memory than the Postgres container's default 64MB `/dev/shm` ("could not resize shared memory segment … No space left on device"); it now runs with a serial plan (~15s). The rebuild also picks each domain's category by a total order (confidence, then manual override, then newest, then slug) — ~346k domains have tied rows, and the unordered HSET loop let whichever arrived last win, so a domain's cached category could differ between rebuilds and between nodes. Repointing a domain's manual override now deletes the previous override rather than leaving two tied overrides behind. The rebuild also deleted the live hash before refilling it, so category lookups missed for the whole rebuild — it now builds into a scratch key and swaps it in atomically. Local DNS record rebuilds are likewise applied atomically.
- **DNS Statistics "Query Volume" chart never loaded**: the chart's query key included timestamps computed at render time, so every response rendered a new key and fired another request — the chart stayed in its loading state while the page requested `/dns/stats` several times a second. The window is now computed at fetch time, refreshed every minute.

### Changed

- **DNS answers ~2× faster**: the resolver awaited ~10 Redis lookups one after another for every query (~0.9ms of pure round-trip time). The independent lookups are now issued concurrently with ioredis auto-pipelining, and the network policy (tens of KB of JSON read on every query) is only re-parsed when it changes. Measured in-process on a live node: allowed queries 0.77ms → 0.48ms, blocked 0.84ms → 0.35ms; local records unchanged. Fail-closed handling of blocklist/category lookup errors is preserved, and local-record and conditional-forwarding queries are still answered before (and without waiting on) the filtering lookups.

## [0.17.6] - 2026-09-28

### Security

- **uuid advisory (moderate, GHSA "missing buffer bounds check in v3/v5/v6")**: backend override pins exceljs's transitive `uuid` 8.3.2 → 11.1.1 (the patched release; still ships a CommonJS build with the same `v4` export exceljs uses). Not exploitable in ClassGuard (exceljs only calls `v4()` without a buffer), but clears the last open Dependabot alert. Verified: clean `npm ci`, `npm audit` reports 0 vulnerabilities, xlsx write/read round-trip including a data-bar conditional format (the exceljs code path that calls uuid).

## [0.17.5] - 2026-09-28

### Changed

- **Dependency follow-up**: dns-engine ioredis 5.11.1 → 6.0.0 (verified functionally against a live Redis) and dns2 3.0.0 → 3.1.1; chrome-extension html-webpack-plugin 5.6.7 → 5.6.8.

### Fixed

- **Metrics sampler now logs local-collect failures** instead of silently recording nothing — previously an unexplained gap in `node_metrics_history` on both nodes at once (carried over from the stale 2026-07-31 batch branch).

---

## [0.17.4] - 2026-09-28

### Added

- **`url_list` blocklist source format** with a format selector in the Blocklists UI: parses Securly-style URL-pattern lists (`*.example.com/`, full URLs). DNS filtering is host-level, so entries scoped to a specific path are skipped rather than over-blocking the whole host. Parsed domains are deduplicated before storage so `domain_count` matches the Redis set cardinality (URL-pattern lists commonly list each domain twice). The format is also editable on existing sources via the API and UI.

---

## [0.17.3] - 2026-09-28

### Changed

- **Dependency batch** (closes 27 dependabot PRs): backend — pg 8.23.0, @aws-sdk/client-route-53 3.1106.0, axios 1.20.0, nanoid 5.1.16, ioredis 6.0.0, google-auth-library 11.0.0, eslint 10.9.0; frontend — @tanstack/react-query 5.102.1, vite 8.2.2, @vitejs/plugin-react 6.1.0, eslint 10.9.0, eslint-plugin-react-refresh 0.5.4, globals 17.11.0, postcss 8.5.26, React type packages; dns-engine — express-rate-limit 8.7.0, axios 1.20.0; chrome-extension — @babel/core + @babel/preset-env 8.0.6, webpack 5.111.1, webpack-cli 7.2.3, css-loader 7.1.5. Base images: node 26.9.0-alpine (all four), nginx 1.31.6-alpine (frontend). Majors (ioredis 6, google-auth-library 11, babel 8) verified functionally.

---

## [0.17.2] - 2026-09-28

### Fixed

- **VPN container build failure on nodes without a warm Docker layer cache**: the pinned `strongswan=6.0.4-1ubuntu3.1` package was superseded in the Ubuntu archive by the `6.0.4-1ubuntu3.2` security release, and the old version is no longer downloadable — `apt-get install` exited 100 and the whole update failed on any node that had to rebuild that layer. Pin bumped to `6.0.4-1ubuntu3.2` (verified with a clean `--no-cache` build; charon-systemd starts).

---

## [0.17.1] - 2026-09-28

### Fixed

- **Admin UI could show the DNS "Site Blocked" page instead of the login page** on an HA node whose `.env` was missing `VRRP_VIP` and/or `CLASSGUARD_DOMAIN` (e.g. restored from a pre-HA backup). When that node held the floating IP, every visit to the UI via the VIP or the public domain fell through nginx's `server_name` match to the DNS-sinkhole `default_server`. Two-layer fix:
  - nginx now serves the admin SPA for **any IPv4-literal `Host`** (a DNS-sinkholed visit always carries the blocked *domain* in `Host`, never a bare IP), so the VIP and node IPs always reach the UI regardless of `.env` completeness.
  - `install.sh` backfills a missing/empty `VRRP_VIP` / `CLASSGUARD_DOMAIN` in `.env` from the replicated database (`radius_ha_config.vip_address` / `tls_config.domain`) on every update, so the domain-name case self-heals cluster-wide. Deliberately set values are never overwritten.

---

## [0.17.0] - 2026-07-28

### Added

- **Scheduled backups with retention** (#168): cron-driven encrypted config backups (daily or weekly at a configured time), written to a dedicated docker volume on the primary node and pruned to a configurable keep-N retention. New "Scheduled Backups" section on the Backup & Restore page (superadmin-only) to configure the schedule, set the encryption passphrase, run a backup on demand, and list/download/delete the stored files. Scheduled files always include the server identity keys (same encrypted format as a superadmin manual export), so list/download/delete are superadmin-only end to end.

## [0.16.2] - 2026-07-28

### Changed

- **Dependency batch** covering all open dependabot PRs (#182, #184–#197):
  - *backend* — `@anthropic-ai/sdk` 0.115.0, `@aws-sdk/client-route-53` 3.1096.0, `express-rate-limit` 8.6.1
  - *dns-engine* — `body-parser` 2.3.0, `express-rate-limit` 8.6.1
  - *frontend* — `react`/`react-dom` 19.2.8, `@tanstack/react-query` 5.101.4, `recharts` 3.10.1, `vite` 8.1.5, `@vitejs/plugin-react` 6.0.4, `postcss` 8.5.23, `tailwindcss`/`@tailwindcss/postcss` 4.3.3, nginx base image 1.31.3-alpine

## [0.16.1] - 2026-07-27

### Security

- **Cleared every high-severity `npm audit` finding across backend, frontend, and chrome-extension** (the CI Security gate had been failing since 2026-07-20):
  - *backend* — `body-parser` bumped; `exceljs`'s vulnerable `archiver`/`unzipper` chains replaced via npm `overrides` (`archiver@8`, `unzipper@0.12` — phone-spreadsheet import/export round-trip verified); `googleapis-common`'s exact-pinned vulnerable `gaxios` overridden to 7.3.0 (googleapis client verified).
  - *frontend* — migrated `react-router-dom@7` → `react-router@8.3.0` (react-router-dom is a re-export shim with no patched release; v8 keeps every API we use — all 41 importing files updated and a 20-route headless render sweep passes). Also `fast-uri`, `postcss`, and `brace-expansion` chains fixed via `npm audit fix`.
  - *chrome-extension* — `crx`'s vulnerable `archiver@5` chain overridden to `archiver@8`, with a `patch-package` shim teaching `crx` archiver 8's class export (`ZipArchive`); extension build + `.crx` packing verified after a clean `npm ci`.
  - Remaining findings are moderate/low only (below the CI gate); the open dependabot PRs covering `body-parser`, `fast-uri`, and `postcss` are superseded by this.

### Fixed

- **Standby nodes could wedge into hours-long "database unreachable" outages while their database was healthy.** Root cause (caught live with the Node inspector): a transient slow-DNS blip made new Postgres connections fail, each 2-second connect timeout enqueued another `getaddrinfo` retry, and libuv only runs 2 concurrent lookups on the default 4-thread pool — so the lookup queue grew faster than it drained (observed at 35,000+ pending requests), leaving the process unable to open any outbound connection for hours until the queue drained on its own. The DNS engine died in sympathy because its per-query device lookup waits on the wedged API. Three-layer fix:
  - `UV_THREADPOOL_SIZE=64` for the api and dns containers — 32 concurrent lookups drains any realistic burst instead of queueing behind 2.
  - The pg pool now keeps connections warm (10-minute idle timeout, TCP keepalive, 10s connect timeout) instead of cycling its last connection every 30 seconds on a quiet standby — removing the constant stream of fresh lookups that fed the feedback loop.
  - A **DB watchdog** probes the pool every 30 seconds (which also keeps one connection alive); after ~5 minutes of continuous failure the process exits so Docker's restart policy brings it back clean — turning a multi-hour wedge into a sub-minute blip even if a novel variant recurs. Disable with `DB_WATCHDOG=off`.

## [0.16.0] - 2026-07-18

### Added

- **Help Center links out to the wiki** — each in-app help article now shows a "View on wiki ↗" link to its public wiki page. The server computes the wiki URL per article (mirroring the `scripts/wiki` generator's page-name rules) and returns it from `/kb`; the base is overridable via a new `wiki_base_url` setting for forks/self-hosts. Completes the two-way link with the wiki, which already records each page's in-app location. (Merged as #177 and folded into this release.)

### Fixed

- **Hardened the update flow so a crashed deploy self-heals instead of wedging.** If an update run died mid–container-recreate (leaving PostgreSQL half-recreated — a container stuck `Created` plus a renamed orphan), the update row stayed at `in_progress` forever, which blocked every future update for that node and required a manual `docker compose up -d` to recover. Two complementary fixes make the flow self-healing and self-verifying:
  - The update-watcher now **recovers a crashed `in_progress` run** — the systemd unit is `Type=oneshot` with `OnUnitActiveSec`, so runs can't overlap; an `in_progress` seen at the start of a fresh tick is therefore a dead prior run, and the watcher re-runs `install.sh` (idempotent) instead of exiting and deadlocking.
  - `install.sh` now brings containers up with `--remove-orphans` (clearing renamed leftovers from a killed recreate) and adds a **database-verification step** that reconciles once and then requires `pg_isready`, so a run that leaves Postgres down fails loudly instead of reporting success on a degraded node.
  - (The watcher's systemd unit already had an effectively infinite start timeout — `Type=oneshot` doesn't inherit the 90s default — so the crash wasn't a systemd timeout; the fixes above make the flow resilient regardless of what interrupts a run.)

---

## [0.15.0] - 2026-07-18

### Added

- **Browsing-log retention is now enforced** — the `dns_log_retention_days` setting was previously read by nothing (logs were kept forever). A daily job now drops TimescaleDB chunks older than the configured window from both browsing-log hypertables — `dns_logs` (DNS queries) and `browser_history` (extension page history), since they're the same class of student browsing data. Unset or `0` keeps everything (unchanged default). `drop_chunks` removes whole chunks, so pruning is cheap regardless of volume.
- **Data-growth metrics** — `/metrics` now reports `db_size_bytes`, `dns_logs_bytes` (compressed hypertable size), and `dns_logs_oldest_age_days`. The last verifies retention is actually working (it should track at or below the retention window); a value climbing past the window means the retention job isn't pruning. These flow automatically into the generated Zabbix template alongside the existing disk-usage metric and trigger.

---

## [0.14.0] - 2026-07-18

### Added

- **Documentation version tracking** — help articles now record the software version that last changed them (`content_version`, bumped automatically whenever an article is edited in the Help Center). The in-app Help Center shows a "reviewed · version" stamp on each article.
- **Repo-native wiki generator** — `scripts/wiki/` holds the wiki generator (`generate.mjs`), the KB export helper (`export-kb.js`), the source for the operations pages (`pages/*.md`), and a maintenance runbook (`README.md`). The generated wiki stamps every page with its last-reviewed date and version, and produces a **Doc Status** index that flags any page drifted 2+ minor releases behind the current version — so "update the wiki after a release" is a documented, repeatable operation.

---

## [0.13.1] - 2026-07-18

### Fixed

- **Standby node metrics took 10+ seconds** — on a node where Kea's control endpoint drops packets instead of refusing (standby nodes never run Kea), every `/metrics` call burned kea.js's full 10s client timeout in the DHCP reachability probe, slowing every Zabbix poll of that node and pushing the node past the wallboard sampler's per-peer timeout (it showed as unreachable). The probe is now capped at 2.5s — a healthy local Kea answers in milliseconds — and the sampler's per-peer timeout is widened to 15s so a degraded-but-alive peer records a slow sample instead of flapping.

---

## [0.13.0] - 2026-07-18

### Added

- **Zabbix 8.0 dashboard export** — Integrations ▸ Zabbix gains a "Download Dashboard (Zabbix 8.0+)" button producing a ready three-page dashboard import file (Overview / Network & DNS / Servers, auto-rotating): stat tiles, RADIUS/DNS graphs, per-node CPU/memory graphs, TLS-cert and disk gauges, and an open-problems panel. Zabbix 8.0 introduced global-dashboard import with objects matched by name, so the file references the generated `ClassGuard - *` hosts and items directly — import the host template first. Servers on 7.0 keep using `infrastructure/zabbix/create-dashboard.py`.

---

## [0.12.1] - 2026-07-18

### Fixed

- **Wallboard peer sampling across nodes** — the metrics sampler authenticated to peers with this node's local `INTERNAL_SECRET`, but each node's env secret can differ; peers showed as unreachable. Node-to-node metrics calls now use the replicated cluster secret (`settings.internal_secret`, same as the HA relays), and `/metrics` accepts either secret.

---

## [0.12.0] - 2026-07-18

### Added

- **Operations wallboard** — new full-screen `/wallboard` page designed for a wall monitor: live RADIUS tiles (sessions, accepts/rejects, pending devices, NAS online, EAP cert countdown), DNS load, per-node server hardware (CPU/memory/disk with history graphs), and HA state. Auto-rotates Network / DNS / Servers panels every 20s with `?rotate=1`. A kiosk URL (Integrations ▸ Zabbix ▸ Wallboard) embeds the metrics token so the TV never needs a login session.
- **Cluster metrics history** — the primary samples every node's `/metrics` once a minute into `node_metrics_history` (48h retention) and serves it via `GET /metrics/history`; `GET /metrics/cluster` returns a live snapshot of all nodes including unreachable ones. `/metrics` now also accepts the cluster-internal secret, so the sampler can poll peers.

---

## [0.11.10] - 2026-07-17

### Fixed

- **Zabbix template import** — the generated monitoring template (Integrations ▸ Zabbix) now conforms to the Zabbix 6.0 import schema: named constants instead of numeric codes for item type, preprocessing step type, value types, and trigger priorities; JSONPath parameters in the `<parameters>` list form; and a required host group (`ClassGuard`, stable UUID) declared at the export root and attached to every host. Previous exports were rejected by the Zabbix import validator.

---

## [0.11.9] - 2026-07-17

### Added

- **Clickable VLAN details** — the VLAN number on the Network ▸ Clients table and the device detail page now opens a popover showing that VLAN's configuration as defined on the controller: network name, purpose, subnet, domain, and DHCP range/DNS. Fetched live from the controller (new `GET /network/controllers/:id/networks`), so it always reflects current config. UniFi controllers only for now; other vendors get a clear "not supported" message.

---

## [0.11.8] - 2026-07-17

### Fixed

- **Switch names resolve for uplinks the device list can't** — some wired clients report a per-port interface MAC as their switch (`sw_mac`) that appears nowhere on the controller's device list, so the 0.11.7 name lookup fell back to the MAC. The controller resolves those uplinks itself in `last_uplink_name`; the sync now uses it (only when `last_uplink_mac` confirms it refers to the same uplink), closing the remaining gap.

---

## [0.11.7] - 2026-07-17

### Fixed

- **Wired clients show their switch name** — hardwired devices displayed a raw MAC address where wireless devices showed the access-point name. The UniFi client API only reports the switch's MAC (`sw_mac`); the sync now cross-references it against the controller's device list — the same resolution APs already got — so the Clients table and device detail page show the switch's real name (with port) for wired connections.

---

## [0.11.6] - 2026-07-17

### Fixed

- **Session expiry no longer freezes the page** — an expired session used to fire a blocking `alert()` from the API wrapper before redirecting; until dismissed the page just sat there, and a pile of dialogs from parallel requests could wedge navigation entirely. Expired sessions now redirect straight to the login page, which shows the "session expired — unsaved changes were not saved" notice as a banner instead.
- **Wrong password shows the right error** — a failed username/password login (HTTP 401) was misclassified as an expired session, popping the session-expired alert and reloading the page instead of showing "Invalid email or password" inline.
- **Auth check can no longer hang the app on "Loading…"** — the profile fetch that runs on every page load is now bounded (15 s); if it stalls (waking laptop, dropped Wi-Fi), the app falls back to the login screen instead of spinning forever.

---

## [0.11.5] - 2026-07-16

### Changed

- **Zabbix moved to Integrations** — the Zabbix monitoring setup (metrics token, server address for agent auto-install, per-node endpoint URLs, template download) now lives in **Integrations ▸ Zabbix** alongside the other external systems, with a summary card on the Integrations overview. The Settings ▸ Monitoring tab is gone.

### Fixed

- **Update watcher: completion report retries** — the final `update-complete` POST fired right after install.sh swapped the containers, when the API is often still starting; a single swallowed failure left the schedule row wedged at `in_progress` (blocking all future updates for that node) even though the update succeeded. The watcher now retries the report for up to two minutes.

---

## [0.11.4] - 2026-07-16

### Fixed

- **Zabbix passive checks can actually reach the agent** — the managed ufw never allowed inbound 10050, so the Zabbix server's passive item polls were dropped even with the agent running. `/ha/firewall-rules` now includes the configured monitoring server and `sync-ufw.sh` reconciles a source-restricted `10050/tcp` allow for it exactly like the Postgres peer rules (DNS names resolved per tick; changing or clearing the address removes the old rule).

---

## [0.11.3] - 2026-07-16

### Fixed

- **Zabbix agent install actually installs** — Ubuntu 24.04 ships no zabbix packages at all, so the agent sync's plain `apt-get install zabbix-agent2` failed on every tick. Both the sync and the manual installer now add repo.zabbix.com's 6.0 LTS apt source first (a 6.0 agent is supported by every 6.0+ server; the manual installer's `--official-repo` flag now selects the 7.0 channel instead).

---

## [0.11.2] - 2026-07-16

### Added

- **Zabbix agent auto-install** — new **Zabbix Server Address** field in Settings ▸ Monitoring: when set, every cluster node's minutely `sync-zabbix-agent.sh` (same reconciling pattern as the FreeRADIUS/keepalived syncs, also run as `install.sh` Step 8e) installs `zabbix-agent2`, deploys the ClassGuard UserParameters, grants the required groups, and points the agent at that server — each node registers under its own node ID, and fresh installs or new HA peers converge automatically. Clearing the field stops managing the agent.

---

## [0.11.1] - 2026-07-16

### Fixed

- **HA: the FreeRADIUS health check never passed** — the generated keepalived config used `script "pidof freeradius"`, but Ubuntu's `pidof` is a symlink to `killall5`, which under keepalived's `enable_script_security` exec path runs without pidof's argv[0], prints usage, and exits non-zero on every invocation. Both nodes ran 60 below their configured VRRP priority for weeks (and a node whose check never succeeds since keepalived start can sit in FAULT — no failover protection). The check is now `/usr/bin/systemctl is-active --quiet freeradius`; `curl` in the API check is fully qualified for the same reason.
- **HA: config changes no longer bounce the VIP** — `sync-keepalived.sh` now applies config changes with `systemctl reload` (SIGHUP) instead of `restart`; a restart on the current MASTER surrendered the VIP during the daemon gap, and `nopreempt` meant it never came back without an admin promote. Falls back to restart only if reload fails.

---

## [0.11.0] - 2026-07-16

### Added

- **Zabbix agent 2 monitoring for cluster nodes** — new `infrastructure/zabbix/` with an installer (`install-zabbix-agent2.sh`), agent UserParameters, and an importable template (`templates/classguard_node_by_agent2.yaml`) that monitors each node separately: all `/metrics` application stats parsed into per-item graphs/triggers, FreeRADIUS/keepalived/update-watcher service state, 1812/udp listening, EAP cert expiry from disk, failed-update markers, VIP ownership cross-checked against the node's VRRP claim, and Docker discovery of every classguard-* container (running/OOM/restarts/memory). HA-aware: the active server is visible per node via `vrrp_state`, with failover, FAULT, and peer-offline triggers.
- **/metrics: RADIUS, certificate and replication metrics** — the Zabbix endpoint now also reports auth accepts/rejects (5m), active sessions, device counts by status, online NAS count, ACME cert days remaining, this node's DB replication lag, and the app version; the generated HTTP-agent template gains matching triggers (peer offline, cert expiring, sustained rejects).

- **RADIUS: Google-OU-based Wi-Fi policies** — BYOD policies can now target a Google OU (subtree match: `/Students` covers every grade OU beneath it; a deeper OU rule overrides a broader one, so "deny `/Employees/Inactive Employees`" beats "allow `/Employees`"). New "A Google OU" option in Wi-Fi Policies with an OU picker fed by `GET /radius/ou-list`. Policy specificity is now user > group > OU (deepest first) > email domain > default. (migration 099)
- **RADIUS: UniFi Setup tab** — wire ClassGuard into the UniFi controller from the UI: one-click creation of the "ClassGuard" RADIUS profile (auth/accounting at the RADIUS VIP with the shared NAS secret, RADIUS-assigned VLAN set to *optional*), per-WLAN actions to point 802.1X at ClassGuard (BYOD) or add MAC auth on top of an existing PSK (corporate NAC), and a MAC Address Format picker. WLAN entries sharing an SSID (one per building/AP group) group into a single row with apply-to-all. Every action confirms before pushing to the live controller.
- **RADIUS: per-NAS default VLAN for device auth** — a MAC-auth accept for a device without its own VLAN now falls back to the NAS entry's default VLAN (NAS Clients tab), so a building's APs/switches can pin that building's corporate VLAN. When neither is set, no Tunnel attributes are returned and the client keeps the WLAN's own network — on per-building WLANs, corporate devices "float" to each building's subnet while VLAN-carrying BYOD policies follow the user everywhere.

### Fixed

- **RADIUS: every over-the-wire authentication failed with a silent 401** — the generated rlm_rest config used a `header {}` block that FreeRADIUS 3.x doesn't support, so the `X-Internal-Secret` header was never sent; and because host FreeRADIUS reaches the API through the Docker port mapping, the API saw the bridge-gateway IP rather than 127.0.0.1 and the localhost bypass never applied. The secret is now injected per-request via `update control { &REST-HTTP-Header += ... }` before every `rest` call in the generated virtual server.
- **RADIUS: `ClassGuard-VLAN` attribute was never defined** — authorize/authenticate responses reference `control:ClassGuard-VLAN`, but no dictionary declared it, breaking attribute mapping on accepts. `sync-freeradius.sh` now adds it (site-local attribute 3900) to the FreeRADIUS local dictionary.
- **RADIUS: EAP-TTLS inner authentication never ran** — `/authorize` answers the inner-tunnel user lookup with `control:Auth-Type = rest`, but the generated inner-tunnel virtual server only defined an `Auth-Type PAP` authenticate section, so FreeRADIUS rejected every real EAP-TTLS attempt before the password ever reached Google LDAP. Added the missing `Auth-Type rest` block; verified end-to-end with eapol_test.
- **Blank white screen after login** — Vite 8's rolldown bundler resolves default imports from webpack-built CJS packages (here `@mdi/react`) to the module namespace object instead of the component, so React threw error #130 while rendering the app shell and every authenticated page was blank. Switched to the named `Icon` export, which resolves correctly under both old and new interop.

---

## [0.10.0] - 2026-07-04

### Added

- **Teacher Scenes** — reusable, teacher-owned allowed-website lists (GoGuardian "Scenes" equivalent): build a site list once, save it under a name, and reapply it when starting or focusing any class. Managed from the Start Class modal; rides the existing lesson focus mechanism. (#103, migration 095)
- **Class sessions vs lessons** — you now start a *Class* (the monitored period) and launch one or more ClassPulse *Lessons* from inside it. Starting a class defaults to **Monitor only** (students keep district filtering) with an explicit **Focus** (allow-list) option, changeable mid-class from the live-class toolbar. In-class ClassPulse launcher with live-session Rejoin. (#105, migration 096)
- **ClassPulse: Import from Google Slides** — teachers import their own decks (per-teacher domain-wide delegation; no sharing/publish needed); each slide becomes a full-fidelity image page, with question pages interleaved in the builder. 75-slide cap; deck remembered for future refresh. (#109, migration 097)
- **ClassPulse: lesson Preview** — see the exact student view (chrome-free) before class, from a Preview button in the builder. (#106, #107)
- **ClassPulse: "Show to Class" projector view** — Mentimeter-style anonymous live results for the board: big join code + joined count, animated answer bars with percentages (correct answer not revealed to the class), and a live word cloud for free-text answers; flagged/hidden responses excluded. (#111)
- **ClassPulse: Library folders, staff sharing, unarchive, image upload** — organize lessons into folders, share school-wide or with specific staff (with revoke), restore archived lessons, and upload graphics/diagrams (PNG/JPEG) directly onto content pages. (#113, migration 098)
- **ClassPulse: session results & history** — sessions list, per-session results page (per-question tallies and per-student answers), Hub recent-sessions with live-session rejoin, and a "View results" path from the ended screen. (#104)
- **PrintOps IP→MAC lookup** + generic API-token registry (Integrations > API Tokens). (#102, migration 094)

### Fixed

- **ClassPulse student flow was unreachable for real students** — the join page required a web sign-in that students were locked out of, and the extension never bridged its login. Managed devices now join silently via an origin-gated extension token bridge; student Google sign-in is permitted only for `/pulse/` destinations. (#104)
- **ClassPulse focus lock locked students out of the session itself** — the lock now opens the session page on class members' devices and exempts it from the overlay; late joiners are locked on join; unlock and session end release the whole roster (ending a locked session used to leave students locked). Extension v0.0.21. (#104)
- **Teacher-paced sync hardening** — a silently dropped socket could strand a student on a stale slide; the join page now polls and reconciles every 10s. Hidden responses can no longer resurface from the live-socket cache on the projector or teach dashboard. (#111, #112)
- Teach dashboard: missing lesson/class names, invisible slide body/teacher notes, blank live text answers, double-counted answers after polls, up-to-30s-stale join counts, missing responded denominator, misleading red gauge on empty rooms/content slides. (#104)
- Class rosters showed emails instead of student names; live-class tiles showed truncated emails; the floating help button covered the Next button on live views. (#104)
- Safety screenshots review page could never display images in a browser (unauthenticated `<img>` against an auth-gated route) — fixed via the new authenticated image component. (#109)
- School-wide lesson shares duplicated on every toggle (unique constraint treated NULLs as distinct). (#113, migration 098)
- Expired-but-unreclaimed Kea leases no longer attribute a reused IP to the previous device's MAC in the PrintOps lookup. (#102)
- CodeQL: path containment for slide-image storage, Drive query escaping, PNG signature validation on downloaded/uploaded images. (#110, #114)

### Changed

- Live-class toolbar restyled: neutral MDI icons on translucent buttons; color reserved for restriction state, live screen-share, and End Class. (#105)
- Google Workspace setup instructions now include the Slides/Drive delegation scopes and API-enablement steps. (#108)

---

## [0.9.3] - 2026-06-30

### Added

- **Mosyle asset-tag writeback** — pushes Snipe-IT asset tags to Mosyle Apple devices (iPads, Macs, AppleTVs) wherever the tag is currently blank, via Mosyle Manager API v2 (`POST /v2/devices`). Nightly 2:30am automation refreshes Mosyle/Snipe-IT source data and re-runs the cross-sync to catch newly enrolled devices. Superadmins get an email alert when the count of MDM devices missing from Snipe-IT changes.

### Fixed

- **Fleet cross-sync** made async to avoid nginx's 60s `proxy_read_timeout` on large device counts; the Cross-Sync page now polls `fleet_sync_log` instead of waiting on the request.

### Security

- Resolved all 73 CodeQL security/quality alerts: LDAP injection, reflected/DOM XSS, prototype pollution via unkeyed object maps (converted to `Map`), log injection, loop-bound injection, type confusion, incomplete URL sanitization, missing rate limiting on `/health`/`/metrics`, a TOCTOU file race in ACME cert issuance, an insecure predictable temp-file path, and per-controller TLS certificate validation for UniFi/Ruckus/Aruba/OneRoster.

---

## [0.9.2] - 2026-06-30

### Added

- **ClassPulse — Phase 7 (reports + admin config)**: session summary PDF report (`classpulse_session` type) with participation stats, per-question response breakdown, and student roster; ClassPulse admin config page (`/admin/classpulse`, gated on the `classpulse` permission) for response retention period, lesson sharing policy, and a drawing-canvas toggle (planned); `classpulse` permission surfaced in the custom roles UI.

### Fixed

- ClassPulse settings decoupled from the general `settings` permission into dedicated `classpulse`-gated endpoints; daily 3:30am cron purges responses past the configured retention window; `own_only` lesson sharing now enforced on both listing and share requests; live multiple-choice response de-duplication fixed to match by `studentId`; off-task alerts show the correct student name and tab title.

---

## [0.9.1] - 2026-06-30

### Added

- **ClassPulse — Phase 6 (live teacher dashboard)**: `TeachSession.jsx`, a full-screen socket-driven session view with an animated SVG Class Pulse Score gauge (color-coded by tier), student presence/help-request/off-task panels, live multiple-choice bar charts and an anonymized short-answer feed with flag/hide moderation, slide navigation with jump-to-slide, classroom lock/unlock, and an end-session flow showing the final Pulse Score.

---

## [0.9.0] - 2026-06-30

### Added

- **ClassPulse — Phase 5 (Lesson Builder UI)**: ClassPulse Hub (stats + quick-launch), Lesson Library (search/status/tag filters, duplicate/archive/delete), and a two-panel Lesson Builder with drag-reorder slides and inline editors for all four MVP question types (Multiple Choice, True/False, Short Answer, Exit Ticket).
- **ClassPulse — Phase 4 (student join page)**: public route at `/pulse/:code`, rendered outside the authenticated app shell, with real-time slide/question sync and MVP question renderers over the existing socket connection.

---

## [0.8.7] - 2026-06-30

### Added

- **ClassPulse — Phases 1–3 (data layer + APIs)**: database schema (migration 091, 9 tables) and core service (join-code generation, Class Pulse Score calculation, response aggregation); full Lesson/Page/Question CRUD API with a new `classpulse` permission key; session lifecycle API (start/next/previous/goto/end), student join flow, classroom-lock integration reusing the existing extension lock endpoints, response moderation (flag/hide), and socket rooms with live Pulse Score broadcasting bridged from Classroom off-task events.

---

## [0.8.6] - 2026-06-30

### Added

- **Infosec IQ Cybersecurity Awareness report** — fleet summary stats, grade distribution, full phishing campaign history, and a high-risk learner list (D/F grade or risk score ≥ 70).

### Fixed

- **Infosec IQ integration status** — `/integrations/status` never returned an `infoseciq` key, so the Integrations overview card and System Health page always showed "Not configured"/offline regardless of actual sync state.

---

## [0.8.5] - 2026-06-30

### Fixed

- **Parent Filter Report** — was gated on the `screenshots` permission instead of `reports`, 403ing admins who had report access but not screenshot access. Replaced the easy-to-miss inline expansion with a proper modal (date range defaulting to last 30 days, student confirmation, visible error banner); PDF filename now uses the student's name instead of their UUID.

---

## [0.8.4] - 2026-06-30

### Added

- **Filter Groups** — penalty-box-style named groups for students who need more restrictive internet access. Each group has a dedicated filter policy assigned. Students added here are filtered by that policy regardless of class or OU. Admin UI at Filtering → Filter Groups with student search, policy assignment, and member management.
- **Groups page labels** — Google Workspace groups are now labeled with a "Google Workspace" badge in the Groups list, distinct from manually created ClassGuard groups.
- **Policy "Block by default" mode** — new toggle in the policy editor Settings tab. "Block by default" (allowlist-only) blocks everything except domains in the policy's Allowed Domains list. DNS engine enforces this immediately without consulting blocklists or categories.

---

## [0.8.3] - 2026-06-30

### Added

- **Dry Run Mode** — superadmin-only troubleshooting mode that bypasses all DNS filtering (blocklist, content categories, lesson mode, penalty box, per-student/subnet policy) while DNS still resolves through ClassGuard. Queries that would have been blocked are logged with `action = dry_run_blocked` for post-session review. Requires typing `CONFIRM` to activate; auto-expires at a configurable interval (30 min, 1 hr, 2 hr, 4 hr). An orange banner in the admin layout warns all admins while a dry-run window is active, with a one-click disable for superadmins.

### Removed

- **Tech Lab** — extracted into its own standalone application. Routes, pages, and the `student_technician` role removed from ClassGuard. Migration 081's DB tables are left in place on existing deployments and can be dropped manually.

---

## [0.8.2] - 2026-06-26

### Fixed

- **APNS WiFi block now covers wired connections** — Macs connected via USB-C ethernet adapters or docks have a separate `ethernet_mac_address` in Mosyle. Previously only the WiFi MAC was blocked, leaving wired 802.1X auth unaffected. Block, unblock, and CSV-import auto-unblock now insert/update both MACs per device. iPads and iPhones are unaffected (no ethernet port). Bluetooth MACs continue to be excluded (not used for 802.1X).
- **Mosyle sync MAC list corrected** — the sync was reading `bluetooth_mac` (undefined) instead of `bluetooth_mac_address`, so Bluetooth MACs were never stored in `mac_addresses`. Also now includes `ethernet_mac_address` in the stored array.

---

## [0.8.1] - 2026-06-26

### Added

- **APNS Push Certificate Workflow** — complete toolset for managing an MDM push certificate replacement in Mosyle (replacing, not renewing, creates a new push topic and breaks MDM connectivity for un-migrated devices):
  - `apns_cert_ok` flag per device (`integration_devices`, migration 085) — `true` = on new cert, `false` = needs re-enrollment, `null` = cert date not yet configured.
  - Mosyle sync automatically computes `apns_cert_ok` per device based on enrollment date vs. the cert replacement date you enter.
  - **Push Certificate Status tab** (Fleet → Apple Devices) — summary stats, per-OS breakdown (iOS / iPadOS / macOS / tvOS), and a scrollable old-cert device list.
  - **tvOS / Apple TV** devices are now included in all cert-status counts and OS filter tabs.
  - **Reconcile from Mosyle Export** — import Mosyle's "Devices — Push Converted" CSV to authoritatively mark which devices are on the new cert. This is the only reliable signal during the overlap window while the old cert is still valid (enrollment date alone has ~4.5 % false-positive rate for districts that wiped and re-enrolled some devices before the cert switch).
  - **Old Cert Expiry Date** field in Certificate Details — required for post-expiry detection.
  - **Detect Stale Devices** button — after the old cert expires, scans every Mosyle device's `date_last_beat` against the expiry date. Any device that has not beaten since expiry has definitively lost MDM connectivity and is marked `apns_cert_ok = false`.
  - **Block Old-Cert Devices from WiFi** — inserts all old-cert device WiFi MACs into FreeRADIUS (`radius_devices`, `status = blocked`, migration 086). Devices are rejected at the next 802.1X auth attempt, forcing students to bring them to IT for re-enrollment. Skips devices with no recorded WiFi MAC.
  - **Automatic WiFi unblock on re-enrollment** — when a CSV import marks a device as converted, its RADIUS block is automatically lifted in the same request. No separate unblock step. The "Unblock Re-enrolled Devices" button remains available for bulk cleanup.

- **Chromebook Lifecycle Flow** (Fleet → Chromebooks):
  - **Google Admin Status filter row** — filter the Chromebook table by Active / Disabled / Deprovisioned alongside the existing AUP and license filters.
  - **Context-aware action buttons** — the Active filter view shows a "Disable Selected" action; the Disabled filter view shows "Re-enable Selected" and "Deprovision Selected".
  - **Deprovisioned callout** — when viewing deprovisioned devices, a blue information panel explains what re-enrollment requires (factory reset, re-enroll in Admin Console, re-apply policies).
  - **Disabled workflow hint** — when viewing disabled devices, a callout explains what end users will see (enrollment lock) and the next available actions.

### Fixed

- **Chromebooks filter lockup** — clicking "Needs License Verification" and then switching to an AUP tab or Google Admin tab had no visible effect; the filters stacked silently because clicking any tab failed to clear the competing filter state. All three filter groups (AUP, license, Google Admin) now enforce mutual exclusion: activating any one clears the other two.

---

## [0.8.0] - 2026-06-26

### Added
- **DHCPv6 (ISC Kea)** — full DHCPv6 support alongside DHCPv4: subnet scopes, DUID-based reservations, active lease view, per-scope and global options, and automatic Kea sync every 10 minutes. `kea-dhcp6` runs in the same container as `kea-dhcp4`, sharing the `classguard_kea` PostgreSQL lease database. Port 547/udp opens on the primary HA node only.
- **DHCPv6 router setup checklist** — collapsible four-step notice on the DHCPv6 page covering M-flag configuration, DNS server assignment, and client verification. Dismissible per-browser via localStorage.
- **Snipe-IT MAC field mapping** — admins can discover all Snipe-IT custom fields and designate which ones hold MAC addresses (supports multiple fields, e.g. wired NIC + wireless NIC). MAC-mapped fields are highlighted green in the device detail modal and used for network presence matching.
- **Snipe-IT device detail modal** — clicking any device row in the Snipe-IT inventory opens a panel showing all raw custom fields, MAC addresses, and which integration sources contributed to the record.
- **Snipe-IT asset tags** — asset tag column added to the device inventory table; asset tags are included in the search filter.
- **LVM disk auto-expansion** — `infrastructure/disk/expand-disk.sh` (invoked by `install.sh`) extends the root LVM logical volume to consume all available disk space on first setup and on re-run after a VM storage increase. Supports both ext4 and XFS.

### Changed
- **HA, RADIUS, NTP pages** — removed redundant "Generate Configs" download cards from the Keepalived, FreeRADIUS, and chrony sections. All three configs are auto-generated from settings and applied by the update-watcher every minute; manual file deployment is not required and the UI implied otherwise.

### Removed
- **IPv6 HE tunnel feature** — tunnel termination and IPv6 routing belong on a dedicated router (pfSense/OPNsense/UniFi when supported). ClassGuard's IPv6 scope is DHCPv6 address assignment and DNS filtering (AAAA queries) only. The tunnel config page, API routes, and service file have been removed; the database table is retained.

---

## [0.7.44] - 2026-06-25

### Added
- **HA join encryption (ECDH)** — joining node generates an ephemeral P-256 keypair and sends its public key with the join request; primary encrypts `JWT_SECRET`, `EXTENSION_SIGNING_KEY`, and replication credentials with AES-256-GCM before responding. Passive network capture of the join exchange cannot recover credentials.
- **Postgres SSL replication** — `install.sh` generates a self-signed TLS certificate for the Postgres container on first run and sets `ssl = on`; existing standby connections upgrade automatically via `sslmode=prefer`; new standby joins use `PGSSLMODE=require` so the initial pg_basebackup and ongoing streaming replication are always encrypted (TLSv1.3).
- **pg_hba auto-management** — `infrastructure/postgres/pg_hba.conf` is now a bind-mounted, version-controlled file managed by the API. When a standby joins requesting replication, the API appends its `hostssl replication` entry and reloads Postgres config automatically. When a node is removed from the cluster, the entry is cleaned up. No more manual pg_hba edits for new standbys.

### Fixed
- **Google SSO (`ERR_STREAM_PREMATURE_CLOSE`)** — gaxios 6.x passes its full options object to the native `fetch()` call, triggering a premature-close error on the Google OAuth token exchange. The `/google` auth route now performs the token exchange with a direct `fetch()` call; `OAuth2Client` is retained only for `verifyIdToken()`.
- **`NODE_ID` default** — `install.sh`'s generated `.env` now uses `NODE_ID=$(hostname)` instead of hardcoded `node1`, so every fresh install gets a unique cluster identity without manual patching.

---

## [0.7.43] - 2026-06-25

### Added
- **IPAM → NAT pairing** — subnets can now be flagged as "Public IP space" (subnet edit modal), causing their IPs to appear in a new "NAT Mapping" picker on any private IP's edit dialog. Selecting a public IP auto-creates a static NAT rule in the NAT tab and keeps it updated as the private IP's hostname changes. The NAT tab gains an "IPAM" column showing which private host each rule is linked to. Public subnets show a green "Public" badge in the Subnets table.

---

## [0.7.42] - 2026-06-25

### Added
- **Multiple VPN profiles** (VPN page) — different subnet access for different people, e.g. a broader "IT Team" profile alongside a more restricted default for everyone else. Assigned to a user or group, same shape as RADIUS Wi-Fi policies' user/group precedence, and resolved from the connecting cert's email identity — every documented enrollment path on this page already sets the cert's CN to the user's real email (Mosyle's `CN=%Email%`, Intune's `CN={{UserPrincipalName}}`, the manual Windows script's `$env:USERNAME@$env:USERDNSDOMAIN`), so no MDM-side change is required. Enforced per connected client via dynamic iptables rules in the VPN container (the IKEv2 tunnel itself stays full-reachability; profile restriction happens at the firewall layer, rebuilt every poll cycle from the agent's session report).

---

## [0.7.41] - 2026-06-25

### Changed
- **Dependency maintenance sweep** — triaged all 24 open Dependabot PRs by actually testing each one (not just trusting a green CI checkmark): 23 merged, 1 dropped as redundant. Notably includes Node 20→26 across the backend, frontend build, and DNS engine images; React 18→19 (with the `react-dom`/`@types/react-dom` companion bump the original PR was missing); Tailwind CSS 3→4 (new `@tailwindcss/postcss` plugin, CSS-first `@theme`/`@utility` config replacing `tailwind.config.js`); `react-router-dom` 6→7; `recharts` 2→3; `eslint` 9→10 (plus two new lint rules — `preserve-caught-error`, `no-useless-assignment` — that caught real, if minor, issues: a few catch blocks were discarding the original error instead of attaching it via `cause`); and routine patch/minor bumps across both `package.json`s and GitHub Actions.
- Found a real, build-passing-but-runtime-breaking regression: Vite 8's new default bundler (Rolldown) renders every page blank (React error #130) despite a clean `npm run build` and lint. Caught only by actually logging in and crawling every admin/teacher route in a browser, not by CI. **Vite and `@vitejs/plugin-react` are intentionally held back** (5.x / 4.x) until this resolves upstream — the two dependabot PRs proposing those bumps were closed with an explanation rather than merged.

### Fixed
- Removed the real school district's domain name, which had been hardcoded as placeholder/example text in three places (a DHCP-import code comment, a DNS zone-name hint, an Integrations test-email placeholder) — not account data, but still real-world identifying information that didn't belong in a public repo's example text.

---

## [0.7.40] - 2026-06-25

### Added
- **Network Tools page** (DNS & Network) — Ping and Traceroute, run with the real binaries directly on whichever node serves the request, plus a "Public IP Address (per node)" card showing what each HA node's own outbound traffic shows up as on the public internet (queried via api.ipify.org). Two nodes behind different upstream NAT can legitimately show different addresses; this also confirms what to allowlist on a vendor's end, or that a failover didn't silently change the apparent source IP.
- Both tools run via `execFile` (no shell) against a strict hostname/IPv4/IPv6 allowlist, the same pattern already used by the IPAM presence-scanner's `fping` calls — arbitrary input is rejected outright before it ever reaches the `ping`/`traceroute` binaries, not just shell-escaped. Verified live with real injection attempts (`; cat /etc/passwd`, `$(whoami)`, oversized strings) — all rejected with a clear "Invalid host" error rather than reaching a shell.
- Added `iputils` and `traceroute` to the backend image (Alpine packages); reused the existing `NET_RAW` capability already granted to the API container for `fping`.

---

## [0.7.39] - 2026-06-25

### Added
- **Seeded the Knowledge Base with real content for every page in the app** — 43 articles, one per top-level admin/teacher page, written from an actual analysis of each page's code rather than guessed from its name, organized into the same Overview / Policies & Safety / DNS & Network / System / Classroom categories already used in the sidebar. Sub-routes (a specific subnet, user, or class detail page) inherit their parent page's article automatically.

### Fixed
- **The floating help button could resolve to the wrong article.** `GET /kb/for-page` matched any article whose `page_paths` was a string-prefix of the current route — correct for genuine parent/child pages (e.g. `/admin/users` covering `/admin/users/:id`), but Dashboard's own path is the bare `/admin`, which is *also* a literal prefix of every other admin route. That made Dashboard's article shadow the real one on every single admin page (clicking the help button from IPAM landed on the Dashboard guide, not the IPAM one). Now orders matches most-specific-first (exact match, then longest matching prefix) and always opens the best match instead of requiring an exact 1-article match.
- Replaced the bare "?" icon with a text label showing the actual matched article's title (e.g. "IPAM", "Backup & Restore") — the icon alone wasn't visibly a link to anything in particular.

---

## [0.7.38] - 2026-06-25

### Fixed
- **Dashboard always showed "Degraded" regardless of actual system health.** The admin Dashboard's `System:` status fetches `/health` directly from the browser over HTTPS (port 443). nginx only proxied that path to the API on the plain-HTTP (port 80) server block — kept there on purpose for the cross-node HA liveness probe, which hits each node's bare IP and would otherwise fail TLS verification (see `frontend/nginx.conf`'s Server 2a comment). The HTTPS server block the admin UI is actually served from had no matching `/health` location at all, so the browser's request fell through to the SPA catch-all and got back `index.html` — which the Dashboard tried to parse as JSON, silently failed, and showed every node as "Degraded" all the time, independent of real backend health. Added a second `/health` proxy location to the HTTPS server block (using the cert it already has), leaving the plain-HTTP one untouched for the HA probe's sake. Confirmed live: `/ha/nodes`, both nodes' direct `/health`, and VRRP state were all healthy the entire time this was showing red.

---

## [0.7.37] - 2026-06-25

### Added
- **Filter Bypass Alerts.** Detects a Chromebook connected to school WiFi (confirmed via the existing UniFi network-controller integration, independent of the Chrome extension) that's generating zero DNS queries through ClassGuard's own resolver — the signature of a student having switched DNS servers, tunneled, or otherwise routed around the content filter entirely. DNS attribution is by source IP (`dns-engine/src/resolver.js`), not anything the extension reports, so this still works even if the extension itself has been disabled. Requires two consecutive detections (~15 min apart) before actually alerting, to rule out a device that just connected. New "Filter Bypass Alerts" page + red staff-wide banner + email (same `safety_alert_emails` audience as other safety alerts, since a circumvented filter is a student-safety concern, not infra) + scheduled check every 15 minutes.
- Scoped down significantly after testing against real data surfaced two false-positive sources, both now excluded automatically: (1) **shared/kiosk/cart accounts** — verified live that one enrollment account was "assigned" 1,729 devices; any assigned-email mapping to more than one device is excluded, since a real student always has exactly one Chromebook and kiosks never generate normal browsing traffic to begin with; (2) **staff devices and non-WiFi devices** — only flags accounts with `role = 'student'`, and a device that isn't currently on school WiFi at all is never checked (there's no way to observe a bypass on a network we never see traffic from). Also added a configurable **active-hours window** (default weekdays 7am–4pm, editable from the page) so a Chromebook idle overnight or over a weekend doesn't get flagged — there's no per-student bell-schedule period awareness yet since no real period data exists yet to drive that, this is a simple global window instead.

### Notes
- An earlier draft of this feature briefly (and accidentally) disabled its own active-hours safety gate on the live system while being tested — caught and reverted immediately, no alerts fired during the window it was open. No production data was lost or corrupted.

---

## [0.7.36] - 2026-06-24

### Added
- **Reports framework.** New "Reports" page: pick a report type, generate a PDF snapshot, download it, and re-download any past one from a saved history (a report is a point-in-time artifact, not a live view — re-fetching a week-old report shows what was true then, not current state). Seeded with three types built off a system-wide schema survey: **IPAM Subnet Utilization** (documented IPs vs. capacity per subnet, flags anything over its alert threshold), **DNS Filtering Report** (query volume, block rate, top block reasons/domains, cache hit rate for a date range — suitable for CIPA/E-rate documentation), and **Device Fleet Health** (counts by source/status across Google Admin/Mosyle/Snipe-IT, stale devices, anything flagged missing/stolen/in-repair). A RADIUS-based report was deliberately left out of this round — live RADIUS session/auth-log data is essentially empty right now (802.1X isn't actively logging real traffic yet), so a report there wouldn't show anything real; straightforward to add to the registry once that's actively deployed. New `reports` permission, admin/superadmin only.
- **Chromebook Lost Mode.** New page to search for a device and see its best available "where might it be" signal, plus lock/unlock it remotely. Built after verifying real constraints against Google's actual API docs rather than assuming: **GPS/geolocation and WiFi access-point identity are not exposed by any Google API for Chromebooks, at all** — not a licensing gap, the data simply isn't surfaced. What IS real: (1) if the device is currently on school WiFi, its live access point name/SSID/signal time, sourced from the existing UniFi controller integration (`network_clients`, matched by MAC through the existing device-consolidation service) — genuinely better signal than anything Google offers; (2) if it's gone offline, its last-known IP and last Google sync time. Lock/unlock uses the Directory API's device action endpoint — confirmed via Google's docs that there is **no per-incident custom message field**; the disable screen always shows whatever's configured once, domain-wide, in Admin Console (Devices › Chrome › Settings › Device › Device disabling) — the UI says this plainly rather than implying a template system that Google's API doesn't support. Requires adding the *write* scope (`admin.directory.device.chromeos`) to the existing service account's domain-wide delegation in Google Admin Console — a one-time action only a Workspace super admin can take; a missing-scope error surfaces with the exact fix rather than a generic failure. New `lost_mode` permission, admin/superadmin only. The disable/reenable action itself was deliberately not exercised against a real device during this build — only search/detail were tested live.

### Notes
- Surveyed every major schema area (RADIUS, IPAM, DNS, safety/screenshots, device inventory, HA, security scans, users/roster) before scoping Reports — found there was no "report" concept anywhere in the app prior to this, every page was a live view only.

---

## [0.7.35] - 2026-06-24

### Added
- **Parent Report.** On a student's User Detail page, staff (teacher for their own roster, admin/superadmin gated by the existing `screenshots` permission) can generate a PDF covering screen time and flagged safety events for a chosen date range, to hand or email to a parent. Deliberately excludes raw browsing/DNS history and the actual screenshot images — describes that an incident happened (category, date, risk tier, status) without exporting the underlying evidence itself. On-demand only; no parent-facing portal/login was built, since longer-term parent access is intended to route through the district's SIS rather than a second login surface in ClassGuard.

---

## [0.7.34] - 2026-06-24

### Fixed
- Resolved the last remaining vulnerability from v0.7.33 (`uuid` < 11.1.1 bundled inside `exceljs`/`gaxios`/`googleapis-common`/`node-cron`'s own nested dependency trees) without the major-version downgrade `npm audit fix` suggested. The real upstream fix is a small bounds-check guard already shipped in `uuid@11.1.1` (which we already use directly) — the nested copies were just stuck on older versions because npm couldn't dedupe them against each package's own declared range. Added scoped `overrides` in `backend/package.json` forcing those four packages' nested `uuid` to `11.1.1` specifically, leaving `exceljs`/`googleapis`/`gaxios`/`node-cron` themselves untouched at their current versions. Verified: all four now dedupe to the single fixed copy, `npm audit` reports 0 vulnerabilities, and exceljs's actual write+read round-trip (used by the Phone System's spreadsheet import/template features) and a real `.xlsx` template download through the live API both still work correctly.

---

## [0.7.33] - 2026-06-24

### Fixed
- Resolved 9 of 10 vulnerabilities surfaced by the new Security Scan (v0.7.32): upgraded `nodemailer` 6.10.1 → 9.0.1 (fixes a real exploitable high-severity SSRF/arbitrary-file-read issue, plus several CRLF-injection issues — verified our usage never touches the affected `raw`/`envelope.size` code paths, and confirmed an actual SMTP send still works end-to-end against a disposable test mail server post-upgrade), and ran `npm audit fix` for `ws`, `engine.io`, and `socket.io-adapter` (non-breaking transitive bumps).
- Deliberately left one remaining moderate finding (`uuid` < 11.1.1, bundled internally inside `exceljs`/`gaxios`/`googleapis`/`googleapis-common`/`node-cron`'s own dependency trees — not something our code calls directly): the only available fix forces major-version bumps to those packages (`googleapis` 148→173 in particular touches the live, carefully-debugged Google Workspace integration), and the underlying issue requires the vulnerable library to pass an attacker-controlled buffer into `uuid()` internally, which none of ours do. Tracked, visible in the Security Scan page, not silently ignored — revisit if it ever escalates or a non-major fix becomes available.

### Notes
- On "fix vulnerabilities from the UI and push to the cluster automatically": dependency upgrades that need actual review (does this break anything we rely on?) go through the same path every other fix in this project has used all session — edit code, rebuild, test, commit, push, then `/ha/schedule-update` rolls it out cluster-wide. That pipeline already is the fix-and-propagate mechanism; a one-click in-app auto-upgrade-and-redeploy button was deliberately not built, since blindly forcing major version bumps (like the `googleapis` one above) without reviewing breaking changes first risks silently breaking a working integration in production with no review step — worse than the vulnerability it'd be "fixing."

---

## [0.7.32] - 2026-06-24

### Added
- **Security Scan page.** Nightly (5:30am) dependency vulnerability scan of the backend's npm packages via `npm audit`, cross-referenced against CISA's Known Exploited Vulnerabilities (KEV) catalog. Surfaces severity, CVE/GHSA IDs, fix-available versions, and KEV matches in a new admin page, with a "Run Scan Now" button for on-demand checks. Gated by a new `security_scan` permission. Honest limitation noted right on the page: KEV is almost entirely enterprise/network-appliance CVEs, not application libraries, so KEV matches here will be rare by nature — that's not the scan failing to work. Frontend dependencies aren't covered by this in-app scan (it only sees the backend container's own lockfile); added `.github/dependabot.yml` covering both backend and frontend npm dependencies, Docker base images, and GitHub Actions, for full-repo automated coverage including PRs.

This is the first piece of a broader security-monitoring ask — open-port/firewall self-checks and OS-level (Postgres/Redis/nginx/Kea image) vulnerability scanning were deliberately scoped out of this version, the latter because it would need Docker socket access to do properly and that's a real privilege tradeoff worth its own decision later, not something to bundle in silently.

---

## [0.7.31] - 2026-06-24

### Added
- **Encrypted configuration backup & restore** (new "Backup & Restore" page). Export a passphrase-encrypted file containing this district's policies, settings, roster, network/DHCP/RADIUS/phone config, and integrations — for moving to new hardware or just keeping a safe copy. Deliberately excludes activity history (DNS logs, browser history, chat, audit trails) and cluster topology, which don't belong in a "move my configuration" backup. AES-256-GCM encryption (fails closed on a wrong passphrase or corrupted file, never silently returns garbage); the cleartext header (created date, ClassGuard version, table list) lets you confirm you're restoring the right file before being asked for the passphrase. Restore is superadmin-only and intended for a freshly-installed, empty server — it deletes then re-inserts every covered table inside one transaction, so a server that already has activity history referencing existing records fails cleanly with a foreign-key error (by design) rather than silently destroying that history. Export is delegable via a new `backup_export` permission. Tested end-to-end against a fully disposable Postgres+Redis instance (never against real district data) including a full restore with row-for-row data verification.

---

## [0.7.30] - 2026-06-24

### Added
- **"Unique blocked domains" view on DNS Query Logs.** A workflow shortcut for triaging what's actually getting blocked — same filters as the existing per-query log (which is unchanged and still the default), but collapsed to one row per domain, sorted by how often it was blocked, with first/last seen and the most recent block reason. Each row keeps the existing "+ Allow" action and domain resolve-lookup, so working through the list to decide what needs to be allowed doesn't require scrolling past hundreds of rows for one popular site. New `GET /dns/logs/unique-domains` endpoint.

---

## [0.7.29] - 2026-06-24

### Added
- **Pagination on the Users page.** `GET /users` was previously unbounded — fine at a few hundred accounts, but a large district can have 40-50k users, which meant one multi-MB JSON response and an unvirtualized table trying to render all of it at once. Now paginates 50/page with Previous/Next controls, capped at 500/request server-side (matching what the policy student-picker dropdowns on Policy Simulator/Policy Editor already request). Response shape changed from a bare array to `{ users, total }`; the one other caller of this endpoint (RADIUS policy's user-search) updated to match.

---

## [0.7.28] - 2026-06-24

### Added
- **Teacher impersonation ("View as this teacher").** Admins can now temporarily view ClassGuard exactly as a specific teacher sees it — their classes, penalty box, lockdown tests — to troubleshoot on their behalf without needing the teacher's password. New "View as this teacher" button on a teacher's profile (Users > teacher > View) opens a 30-minute session; a persistent purple banner shows who's impersonating and lets them exit at any time, returning to the original admin session. Every session start/end and every change made while impersonating is recorded in a new append-only `impersonation_audit` table (migration 069), visible on a new Impersonation Audit page. Restricted to teacher accounts only (not other admins/superadmins) and gated by a new delegable `impersonate_users` permission — superadmins always have it, admins need it explicitly granted via Custom Roles. Impersonation tokens can't be refreshed/extended past their 30 minutes; ending and re-starting is required, so there's always a bounded, re-confirmed window rather than an indefinite one.

---

## [0.7.27] - 2026-06-24

### Added
- **DNS cache hit rate on DNS Statistics.** New "Cache Hit Rate" card shows what fraction of allowed queries were served from dns-engine's existing Redis response cache vs. required a real upstream lookup, over the same time window (1h/24h/7d/30d) as the rest of the page — previously this was invisible; the cache itself has always been there (Redis, TTL from the real upstream response capped by Settings > DNS & Retention's "DNS Cache TTL"), there was just no way to see it working. New `cache_hit` column on `dns_logs` (migration 068), threaded through dns-engine's resolver → ring-buffer logger → Redis stream → scheduler drain, the same path every other DNS log field already takes — no new infrastructure, just one more fact recorded per query.

---

## [0.7.26] - 2026-06-24

### Added
- **Server resource usage on the System Health page.** New "Server Resources" section shows CPU load, memory, and disk usage for this node and every other known cluster node — so you can tell if a server is close to or exceeding capacity, not just whether services are up. Color-coded gauges (green/amber/red at 70%/90% thresholds). New `GET /system/resources` endpoint; disk usage (previously not collected anywhere) added via a small shared `systemResources.js` helper, reused by `/metrics` so Zabbix gets the same numbers — including two new triggers in the generated Zabbix template (disk above 90%, sustained CPU load above 90% for 5+ minutes). Cross-node resource fetching reuses the existing Zabbix metrics token (auto-generated now if one doesn't exist yet) rather than `INTERNAL_SECRET`, which is deliberately node-local and never synced across the cluster — the token works because it lives in the `settings` table, which already replicates HA-wide.

---

## [0.7.25] - 2026-06-24

### Added
- **Send test email from Settings > Communications.** Verify the mail server (SMTP) configuration works by sending a real test email to any address, right after configuring it — instead of only finding out it's broken when a real Safety Alert tries to fire. New `POST /settings/smtp/test` endpoint (gated by the same `settings` permission as the rest of the SMTP config), separate from Safety Alerts' existing test (which sends to the configured alert recipient list specifically) since this tests the mail relay itself.

---

## [0.7.24] - 2026-06-24

### Fixed
- **Bell Schedule: no explanation when a schedule can't be deleted.** The default schedule's "Set as default"/"Delete" buttons were simply hidden with no explanation when viewing it — if it was also the *only* schedule (e.g. after promoting a new schedule to default and deleting the original default), there was no way to tell why, or what to do about it. Now shows an explicit notice: the default schedule can't be deleted while it's the default (there must always be a fallback), and explains the fix — set a different schedule as default first, creating one if needed. Also surfaces a real error message if a set-default/delete request ever fails for any other reason, instead of failing silently.

---

## [0.7.23] - 2026-06-24

### Added
- **Multiple bell schedules.** Bell Schedule now supports more than one schedule district-wide — e.g. a Middle School split across two staggered schedules for hallway capacity — instead of assuming every student follows the same period times. Create as many named schedules as needed, each with its own periods (period labels can repeat across schedules with different times). Assign a schedule to a group of students via **either** their Google OU (longest-prefix match, same pattern Policies already uses) **or** their OneRoster-synced grade level (exact match) — never both at once; a district-wide toggle picks one matching strategy so there's always exactly one unambiguous answer for which schedule a student follows. Anyone with no matching assignment falls back to a designated default schedule. New `bell_schedules` and `bell_schedule_assignments` tables, `bell_schedule_periods` now scoped per-schedule (migration 067). The nightly teacher-period-utilization batch job now resolves each enrolled student's own schedule individually rather than assuming one global set of period times, so utilization reporting stays accurate for a Middle School (or any district) running more than one schedule. Building/school-level matching isn't supported yet — OneRoster doesn't sync that data into ClassGuard today, which would be new sync work, not just a new matching rule.

---

## [0.7.22] - 2026-06-24

### Added
- **Built-in roles unified with the custom permission system.** Super Admin, Admin, and Teacher are now real rows in the roles table instead of hardcoded strings with no manageable permission set. Super Admin is locked — always has every permission, can't be edited or weakened, so there's always a guaranteed full-access account. Admin defaults to every permission (matching today's behavior) but is now editable, so a district can narrow what admins can do. Teacher gets a real, editable row too, ready for teacher-specific permission keys as they're added (none exist in the catalog yet, so its checkbox grid starts empty). Existing admin/teacher/superadmin users were backfilled to point at the matching built-in role; anyone already on a custom role keeps it. New `is_builtin`/`is_locked`/`base_role` columns on `custom_roles` (migration 066); built-in roles can't be deleted or renamed, and the locked one rejects permission edits outright. The local-user-creation and per-user role dropdowns are now one unified picker sourced from the real roles list (built-in + custom) instead of four disconnected hardcoded strings — picking a role now actually assigns its permission set.

---

## [0.7.21] - 2026-06-24

### Added
- **Domain-based Wi-Fi policies.** Wi-Fi Policies (RADIUS / NAC) can now target an email domain in addition to a specific user or group — e.g. allow `@school.org` staff but deny `@students.school.org` on a given SSID. Domain rules are checked in `/radius/authorize` *before* the existing per-user lookup, independent of whether that account is even synced into ClassGuard's own Users table — a district that hasn't (or never will) sync students into Users still gets a real, explicit deny decision rather than an accidental pass-through that could start working the moment sync coverage changes. Per-SSID by design (a domain rule requires an SSID, same safety rule the existing default/catch-all policy already followed) and exact-domain matching — `students.school.org` and `school.org` are treated as distinct domains, not a subdomain wildcard. New `email_domain` column on `radius_user_policies` (migration 065); rejections at this stage now log to the Auth Log the same way the existing per-user/group rejections do (previously didn't log at all before reaching `/authenticate`).

---

## [0.7.20] - 2026-06-24

### Fixed
- **LDAP search-then-bind (v0.7.19) failed with `stringToWrite must be a string`.** `ldapjs` v3's `SearchEntry.objectName` getter returns a `@ldapjs/dn` `DN` *object* instance, not a plain string — `searchUserDn()`'s `entry.objectName || entry.dn?.toString()` let that object through un-stringified whenever `objectName` was truthy (which it always was), and passing it on to `bind()` broke downstream. Confirmed live against a real Workspace directory with a deep, multi-level OU structure (several sub-OUs nested under the top-level Users OU) — meaning the old hardcoded-DN approach this replaced in 0.7.19 was already broken for most real accounts, not just a hypothetical edge case. Fixed by forcing `String(...)` on whatever `objectName`/`dn` returns, once, rather than relying on truthy-object short-circuiting to coerce correctly.

---

## [0.7.19] - 2026-06-24

### Fixed
- **Google Secure LDAP authentication only ever worked for one bind DN/OU structure.** `radiusLdap.js`'s `authenticateUser()` guessed a fixed `uid=<email>,ou=Users,<base_dn>` bind DN, which breaks the moment a district's Workspace org separates students and staff into different OUs — exactly the situation a district with e.g. `@school.org` staff and `@students.school.org` students in one Workspace org runs into. Replaced with search-then-bind: search the whole base DN (subtree scope, `mail=<email>` filter) for the user's real DN first, using the same cert-authenticated connection Google's "Read user information" permission already authorizes, then bind as whatever DN that search actually returns to verify the password. Works for any domain/subdomain/OU combination in one Workspace org through the one LDAP connection — no per-domain config needed.
- **"Test Connection" failed with `self-signed certificate` even with valid Google-issued client cert/key.** Root cause: the LDAP connection wasn't sending SNI (Server Name Indication), so Google's front end returned its own diagnostic fallback certificate (`CN=invalid2.invalid`, "No SNI provided — please fix your client") instead of `ldap.google.com`'s real, legitimately-issued certificate chain — which then correctly failed validation as self-signed. Fixed by explicitly setting `servername: 'ldap.google.com'` on both TLS connections (ldapjs doesn't derive this from the connection `url` on its own).

### Added
- Moved Google Secure LDAP setup from RADIUS / NAC → HA & Config (where it never conceptually belonged — it's a Workspace-level credential, not a VRRP/failover setting) to Integrations → Google Workspace → Secure LDAP, alongside the other Google connections it's a sibling of. RADIUS page now links to its new home.
- New status card replacing the old wizard-only flow: shows at a glance whether LDAP is configured/enabled/actually connecting right now (auto-tests on page load, not just on a button click), with one-click enable/disable and re-test. New "Test a real login" form lets an admin verify any specific account (any domain/OU) authenticates correctly — credentials are typed directly into ClassGuard's UI and never appear in chat, logs, or storage; the password is discarded immediately after the one verification call. New `POST /radius/ldap/test-user` backend endpoint backs this, calling the exact same `authenticateUser()` FreeRADIUS uses in production.

---

## [0.7.18] - 2026-06-24

### Fixed
- **install.sh could silently skip steps after a self-update.** `git pull --ff-only` in Step 0 can rewrite `install.sh` itself while this same process is still executing it; bash doesn't re-read a running script as it goes; it keeps reading from its buffered position in the *old* file, which after a pull that changes file size/content lands on arbitrary wrong bytes in the *new* file rather than continuing in logical order. Confirmed live: this is exactly what happened on classguard2's first run after 0.7.17 added three new install steps — it pulled successfully, rebuilt the containers correctly (hence reporting the right version), but silently jumped from "Step 7 — Health check" straight to whatever ended up at the old "Step 8" byte offset, skipping the new firewall/keepalived/chrony/FreeRADIUS steps entirely. Now re-execs the freshly-pulled script immediately after a real pull, so everything after that point is guaranteed to come from the file actually on disk, read from the start.

---

## [0.7.17] - 2026-06-24

### Added
- **FreeRADIUS deployment automation**, completing the `track_freeradius` flag that VRRP health-checking already relied on (see 0.7.16) by actually deploying the service it was supposed to be tracking. New `GET /radius/freeradius-sync` (self-scoped, same trust boundary as `/ha/vrrp-sync`) returns this node's clients.conf/rest/eap/virtual-server config, generated from the real NAS list and the node's own `INTERNAL_SECRET`. New `infrastructure/freeradius/sync-freeradius.sh` installs FreeRADIUS if missing, deploys config, generates the EAP TLS certificate once (never rotated automatically — a rotating cert would invalidate already-trusted device profiles for no reason), and restarts only on a real change. Runs on every node, not just the primary, since the VIP can land on any of them. `/ha/firewall-rules` now opens 1812/1813 udp whenever `track_freeradius` is on. Wired into `install.sh` as Step 8d.
- Fixed four FreeRADIUS config-generation bugs in `services/keepalived.js` that had never actually been tested against a real `freeradiusd` until this deployment: an `rlm_rest` module referencing an empty/unreachable `${..tls}` block (removed — these calls are plain HTTP to localhost, TLS settings were never applicable), a single-line `cache { ... }` block FreeRADIUS's parser rejects without commas (reformatted to one setting per line), an unlang condition comparing `Tunnel-Type` as a quoted string instead of FreeRADIUS's required bare enum value (`== VLAN`, not `== 'VLAN'`, and needs the `&` attribute-reference prefix), and a doubled `${cadir}/certs/...` path (`${cadir}` already points at the certs directory).

### Fixed
- Corrected the 0.7.16 changelog entry below — the keepalived comment-stripping safety fix did *not* fully prevent a live incident as originally written here. It correctly avoided false-positive restarts, but a **genuine** config change (a `failover_priority` edit) still triggered a real restart on the live VRRP MASTER, which combined with a separately pre-existing, stale `track_freeradius` health-check penalty to cause an actual ~15 minute VIP role flip (classguard-1 lost MASTER to classguard2). Fully diagnosed and resolved same day — see `project_state_vrrp_nopreempt_incident` in project memory for the full writeup; the short version is `nopreempt` means a priority fix alone never reclaims MASTER, only a genuinely uncontested election does.

---

## [0.7.16] - 2026-06-24

### Added
- **Automated VRRP/keepalived and NTP server (chrony) sync**, extending the same pattern as v0.7.15's firewall automation to the other two host-level config bundles that were previously manual download-and-deploy-yourself steps. New `GET /ha/vrrp-sync` (this node's own rendered keepalived.conf + notify.sh, self-scoped rather than the admin-facing all-nodes bundle) and `GET /ntp/server-sync` (chrony.conf, identical on every node — no leader-election concept there). New `infrastructure/keepalived/sync-keepalived.sh` and `infrastructure/chrony/sync-chrony.sh`, both no-op entirely unless actually configured (a real VIP / the NTP server feature switched on), run once during install.sh and every minute by the update-watcher. `/ha/firewall-rules` now also opens 123/udp when the NTP server feature is enabled.

  Both sync scripts deliberately normalize away comments and whitespace before deciding whether to restart anything — the config generators embed a live timestamp plus other comment text that can drift between versions without anything *functional* changing, and restarting keepalived on a false-positive diff risks an actual VRRP role flip on the live MASTER (a brief advertisement gap during restart can let a BACKUP node grab MASTER, and `nopreempt` means the original node won't automatically reclaim it afterward). **Correction (see 0.7.17 above): this normalization worked exactly as intended, but didn't prevent every restart — only cosmetic-only ones. A real config change still restarts the service, and on this node's first real one, that exposed a separate pre-existing issue that caused an actual ~15 minute live VRRP role flip.**

---

## [0.7.15] - 2026-06-24

### Added
- **Automated firewall setup and ongoing sync**, closing the gap where every `ufw`/`fail2ban` rule applied earlier this session was entirely manual and one-time, with nothing keeping it current as the cluster changes. New `GET /ha/firewall-rules` computes the correct rule set for whoever calls it based on its actual role (DHCP/VPN ports only ever appear for a primary, and VPN specifically only if `vpn_config.enabled` is true — standbys never run Kea/VPN at all per `install.sh`) and live cluster membership (the Postgres-allow list is built from whichever standby IPs are *currently* active, pulled from `nodes.api_url` since `nodes.ip` is just an unused placeholder). New `infrastructure/firewall/sync-ufw.sh` installs `ufw`+`fail2ban` if missing and reconciles rules to match — added once during `install.sh` (new Step 8) and re-run every minute by the existing host-level update-watcher, so a 3rd node joining (or one leaving) updates the primary's Postgres firewall rule automatically within a minute, with zero manual SSH access required. The VPN status port (9999, unauthenticated) deliberately never appears in the generated rule set under any role/config combination.

---

## [0.7.14] - 2026-06-24

### Added
- **Automatic database promotion for HA failover**, opt-in and off by default. Previously, a VRRP failover moved the floating IP automatically but left the standby's Postgres read-only until an admin manually clicked "Promote to Primary" — every write would 500 until someone noticed and acted. A standby now auto-promotes itself once it has held VRRP MASTER *and* independently confirmed the old primary is unreachable, continuously, for a configurable grace period (default 5 minutes). With 3+ nodes, "confirmed unreachable" requires a quorum vote from the other nodes (`GET /ha/can-reach-primary` on each), not just this standby's own view of the network — a 2-node cluster has no quorum to take and falls back to that standby's own judgment alone, which the new HA page warning calls out explicitly as meaningfully less safe (a one-sided network partition is indistinguishable from a real primary failure with only two nodes). Fires a superadmin-only in-app banner + email (new `role:superadmin` socket room, deliberately separate from the general safety-alert recipient list — this is an infra event, not a student-safety one) so an admin can check for split-brain before trusting both copies still agree.

---

## [0.7.13] - 2026-06-24

### Fixed
- **nginx upstream resolution bug that silently 502'd every API call after a backend rebuild.** `frontend/nginx.conf` proxied to `api`/`scep` as a literal hostname, which nginx resolves once at config load and caches forever — since `classguard-api` gets a new container IP every time it's recreated (the normal `docker compose build && up -d` update flow), any update would 502 the entire admin UI, all socket.io connections, and cross-node HA heartbeats until something incidentally also reloaded nginx. Found live in production. Converted every `api`/`scep` proxy_pass to nginx's `resolver` + variable pattern (matching the existing fix already in place for `scep`) so the upstream re-resolves per-request instead of caching indefinitely. Along the way, hit and fixed nginx's well-known variable-`proxy_pass` gotcha (it drops the original request path entirely unless explicitly told to forward `$request_uri`, or for the `/scep/` prefix-stripping case, `$uri$is_args$args` after an explicit `rewrite ... break`) — first attempt at the fix silently broke every proxied route in a different way before this was caught and corrected.
- **VPN client certificate enrollment (SCEP) crash-looping with "PEM decode failed".** `node-forge`'s PEM encoder emits strict RFC 1421 CRLF line endings; strongSwan's parser (the VPN container) tolerates that, but the SCEP server's Go-based PEM parser doesn't, so the container never came up once SCEP was actually enabled. `backend/src/services/ca.js`'s `generateCa()` now normalizes to LF before returning; the already-generated CA already in this deployment's database was normalized in place (same CA identity/fingerprint, just fixed line endings — safe since no devices had enrolled yet).

---

## [0.7.12] - 2026-06-24

### Added
- **Firewall / Ports Reference on the HA page**, built after manually hardening classguard-1's host firewall (ufw + fail2ban) surfaced that nothing documented which ports are pure LAN traffic between cluster nodes vs. which need forwarding through the district's edge router. New section on `HaPage.jsx`: a LAN-internal table (VRRP protocol 112, Postgres replication restricted to the peer node, inter-node HTTP) and a router/edge table (VPN IKEv2 ports, conditionally required TCP 80/443 for off-campus extension sync), plus an explicit "do not forward" list (SSH, Postgres, DNS, DHCP). Pulls live values (VIP, peer node, VPN enabled, TLS validation method) rather than hardcoding them — caught and fixed a real bug during verification where the page asserted "DNS-01, no port forwarding needed" unconditionally, when this deployment is actually configured for HTTP-01 (which *does* require forwarding 80/443) — the TLS note is now conditional on the real configured `provider`.

---

## [0.7.11] - 2026-06-24

### Added
- **Local-password account management (superadmin-only)**, closing a real continuity gap found while setting up a test account: `POST /api/v1/auth/setup` only ever works once (fails with 409 the instant any user exists), and there was no other route anywhere to create a user or set/reset a password. In practice this meant only the single original setup account could ever log in without Google Workspace SSO — any outage or misconfiguration there, and there'd be no way in besides that one account. New `POST /api/v1/users` (create a local-password account, any role) and `PUT /api/v1/users/:id/password` (set/reset a password on *any* existing user, including Google-synced ones, as an SSO-outage fallback) plus matching UI: "+ Add Local User" on the Users page, "Set / Reset Local Password" on a user's detail page. Password hashing extracted from `auth.js` into a shared `services/passwordHash.js` so login, setup, and these new routes can never drift apart.

---

## [0.7.10] - 2026-06-24

### Changed
- **Sidebar Admin/Teacher switcher is now a dropdown** instead of a fixed two-button toggle (`NAV_VIEWS` array in `Layout.jsx`). Purely a control-rendering change — `cg_nav_view` localStorage persistence and the admin/teacher nav-switching logic are unchanged. Adding a future view down the line (e.g. a counselor- or IT-focused nav) is now a one-line addition to `NAV_VIEWS` plus its own nav-section condition, rather than a layout rewrite.

---

## [0.7.9] - 2026-06-24

### Changed
- **Reorganized Settings > Safety Alerts**, which had mixed three unrelated concerns under one tab: the SMTP mail relay connection (reusable infra), who receives an urgent alert + the test-send button (an application-level policy decision), and Flagged Keywords (a content-filtering feature, not a server setting). Split into:
  - **Settings > Communications** — just the mail server connection (host/port/TLS/user/password/from). Settings now only covers true server/infra config.
  - **New "Safety Alerts" page** (Policies & Safety nav, new `safety_alerts` permission key) with two tabs: **Flagged Keywords** (moved as-is) and **Alerting** (recipient list + send-test-alert, moved as-is).
  - Re-gated the four keyword-management routes and added dedicated `GET/PUT /settings/safety-alert-recipients` endpoints under the new `safety_alerts` permission, instead of leaving them on the generic `settings` permission — otherwise a custom role granted only the new page wouldn't actually be able to load or save anything on it (RBAC gap closed before it ever shipped). `safety_alert_emails` removed from the generic `/settings` endpoint's allowed-keys list since it now has its own narrower-scoped route.

---

## [0.7.8] - 2026-06-24

### Added
- **Basic upstream internet/DNS connectivity monitoring**, for districts without a separate NMS (Zabbix etc.) who still want a quick answer to "is it our DNS, or the internet connection itself" without digging through container logs. Built after this same session's real incident where this host's own outbound DNS to api.github.com was intermittently failing with no record of it anywhere. Every 2 minutes, checks (1) DNS resolution of a real domain through the actual configured upstream resolvers (same servers/failover order dns-engine itself uses) and (2) raw TCP connectivity to fixed public IP literals (1.1.1.1 / 8.8.8.8), deliberately bypassing DNS entirely — separating "DNS is broken" from "the whole internet connection is down." History (90-day retention) and current status surface as a small widget on the Admin Dashboard, gated by a new `internet_monitoring` permission key (unrestricted by default, same as every other admin-tier feature). Three consecutive failures (~6 min) triggers a staff-wide in-app banner + best-effort email (reusing the safety-alert SMTP pipeline); a matching recovery notice fires once the streak clears. Streak detection is derived from the persisted history rather than in-process state, so it survives the frequent API restarts this dev-style host does. New migration 064 (`internet_health_checks`).

---

## [0.7.7] - 2026-06-24

### Fixed
- **A transient DB connection blip could crash the entire API process.** The HA split-brain probe in `startHeartbeat()`'s 30s timer queried `nodes` for peer URLs with no `.catch()` guard, unlike every other query in that function. A `setInterval` callback has no error boundary the way an Express route handler does, so an unhandled rejection there terminates the whole Node process — confirmed live: a single `pg-pool` "Connection terminated due to connection timeout" crashed the API and it stayed down for over an hour, since `node --watch` does not auto-restart after a crash exit (only on a watched file change). Added the same `.catch()` fallback every sibling query in this function already has. Found and fixed by restarting the live, down API and root-causing the crash log.

---

## [0.7.6] - 2026-06-23

### Fixed
- **One malformed DNS log or browser-history record could silently halt that entire stream forever.** `insertDnsLogBatch`/`insertBrowserHistoryBatch` insert a whole drain cycle's records in one `unnest()`-based statement — a single bad value (e.g. an invalid UUID) fails the *entire* batch, and since the drain only advances its Redis stream cursor after a successful insert, the same bad batch would retry identically every cycle, blocking every record behind it indefinitely with no skip path. Both functions now fall back to inserting one record at a time on a bulk-insert failure — every good record still lands, and only the genuinely malformed one gets logged (full record content + error) and dropped, not retried again. Verified live against the real `classguard:dns-log` and `classguard:tab-events` streams with one good + one deliberately malformed record each: good record landed, bad one logged and skipped, real production traffic continued draining normally throughout.

---

## [0.7.5] - 2026-06-23

### Fixed
- **EXTENSION_SIGNING_KEY never synced when a node joins the HA cluster.** Same class of bug as v0.7.3's `JWT_SECRET` fix. This key is optional (only set if an admin has ever run the one-time `generate-key.js` keygen) but when it is set, every node needs the identical value or `extension-builder` mints a different Chrome extension ID on that node, silently forking the auto-update story between nodes the moment anyone builds the extension there. `/join` now hands it back alongside `JWT_SECRET` when present, and `/join-cluster`'s generated setup script patches it into the joining node's `.env` (using a `#`-delimited `sed`, since unlike `JWT_SECRET`/`DB_PASSWORD` this is full unfiltered base64 and can contain `/`) and restarts `extension-builder`. Fixes future joins only.

---

## [0.7.4] - 2026-06-23

### Fixed
- **A custom-role-restricted admin could still create/edit/delete any class district-wide.** `classes.js`'s admin-tier `POST/PATCH/DELETE /` sit on top of a `requireMinRole('teacher')` blanket gate (reachable only via the Teacher-nav view, which any admin/superadmin can switch into) and had no permission key in the custom RBAC system shipped in v0.7.0 — there's no dedicated Admin nav item for class management, so it was missed. Added a `classes` permission key and gated all three routes with `requirePermissionIfAdmin`. Also fixed an unrelated pre-existing bug found while verifying this: `POST /classes` referenced a column (`google_course_id`) that's never existed — the real column is `google_classroom_id` — so creating a class via this API has been silently 500ing regardless of permissions.

---

## [0.7.3] - 2026-06-23

### Fixed
- **JWT_SECRET was never synced when a node joined the HA cluster.** Every node independently generates its own `JWT_SECRET` at install time (`install.sh`), and the join flow (`/ha/join`, `/ha/join-cluster`) already syncs `DB_PASSWORD` the same way for Postgres replication — but never extended that to `JWT_SECRET`. Net effect: a session minted on the primary was never actually valid on a standby, so every logged-in user got silently bounced to the login screen the moment VRRP failed over. `/join` now hands back the primary's `JWT_SECRET` unconditionally (not gated behind requesting DB replication), and `/join-cluster`'s generated setup script patches it into the joining node's `.env` and restarts its `api` container. This fixes future joins only — nodes that already joined before this fix need a one-time manual `.env` sync.

---

## [0.7.2] - 2026-06-23

### Fixed
- **VRRP auth password leaked in plaintext via the HA/RADIUS config API.** `GET/PUT /api/v1/ha/vrrp` and `GET/PUT /api/v1/radius/ha` both returned `vrrp_auth_password` in the raw JSON response, and the HA Cluster and RADIUS pages pre-filled it directly into a password input. Found while wiring Settings ▸ Monitoring to the same endpoint for the v0.7.1 Zabbix fix. Now redacted (`vrrp_auth_password_set` boolean instead) using the same pattern already used for TLS provider credentials; "leave blank to keep" continues to work since omitted fields were already handled correctly on write. Config-bundle download endpoints (which generate the actual `keepalived.conf`) are unaffected — they still need and return the real value.

---

## [0.7.1] - 2026-06-23

### Fixed
- **Zabbix monitoring didn't account for the HA/VRRP cluster.** The `/metrics` endpoint and its generated Zabbix template predated the N-node HA work and treated ClassGuard as a single box — polling only the VIP can never reveal a failover, since the VIP always answers as whichever node currently holds MASTER. `/metrics` now reports each node's own VRRP role (`vrrp_state`, `is_vrrp_master`, `failover_priority`), and the generated Zabbix template creates one host per cluster node *plus* one for the VIP (pulled live from the `nodes` table, so it generalizes to however many nodes are in the cluster), with a trigger per node on VRRP-role-changed and a cluster-wide split-brain trigger if more than one node ever reports MASTER at once. Settings ▸ Monitoring now lists every node's metrics URL instead of a single guessed endpoint.

---

## [0.7.0] - 2026-06-22

### Added
- **Custom permissions/roles for admin-tier users.** Previously every `admin`-role account had access to the entire admin surface — no way to give a front-office/help-desk staffer just Users + Unblock Requests without handing them Network, DHCP, VPN, and Settings too. Superadmins can now create named roles (Roles & Permissions, superadmin-only) bundling any combination of ~27 feature-area permissions, and assign one to any admin-tier user from the Users page. A user with no custom role assigned keeps full, unrestricted access — today's default behavior, unchanged. Role assignment, HA promote/VRRP, VPN CA/key material, TLS issuance, and other infrastructure-control endpoints remain hardcoded superadmin-only and are never delegatable through this system. `superadmin` itself is always fully unrestricted.

---

## [0.6.12] - 2026-06-22

### Added
- **Teacher Live View Phase 5** (final phase): Admin/Teacher nav switcher. Admins and superadmins who also teach a class previously had no way to reach the classroom-only sidebar (My Classes / Penalty Box / Lockdown Tests) — only plain `teacher`-role accounts saw it. Added a segmented Admin/Teacher toggle to the sidebar (admin+ only) that swaps which nav renders, persisted per-browser. Purely a navigation switch — underlying data access is unchanged either way.

---

## [0.6.11] - 2026-06-22

### Added
- **Teacher Live View Phase 4**: a teacher's own lesson history.
  - Each class page gained a **Past Lessons** tab listing every lesson session ever run for that class — name, start time, duration, allowed domains, participant count, and blocked-attempt count.
  - Clicking a past lesson expands its full browsing activity (every student, every page visited during just that session), with the same inline "why was this blocked" trace used elsewhere.
  - New `GET /classes/:id/lessons` endpoint, teacher-roster-scoped — stats come from `browser_history.lesson_session_id` (Phase 3).

---

## [0.6.10] - 2026-06-22

### Added
- **Teacher Live View Phase 3**: session-scoped history + filter simulator, from the active-lesson view.
  - `dns_logs` and `browser_history` rows are now tagged with the active `lesson_session_id` (when one applies), threaded through the same Redis-stream pipeline `device_id` already used. Strictly scoped — clears to `NULL` the moment a lesson ends.
  - Each student tile in the live lesson view gained a **History** toggle showing just that student's activity during the current lesson session, with an inline "why was this blocked" trace on flagged rows.
  - The filter simulator (`POST /policies/simulate`) is now teacher-accessible (scoped to their own roster, no raw `policy_id` probing) — each student tile also gained a **Test URL** quick-check.

---

## [0.6.9] - 2026-06-22

### Added

- New **Artificial Intelligence** filter category — chatbots (ChatGPT,
  Claude, Gemini, Character.AI, Copilot, Perplexity, etc.), paraphrasing/
  essay tools (QuillBot, Jasper, Copy.ai), and image/video/voice
  generators (Midjourney, RunwayML, ElevenLabs). Hand-curated since
  neither upstream blocklist source covers AI tools. Opt-in, not blocked
  by default — same tier as Social Media/Gaming/Streaming; add a block
  rule per-policy under Categories if you want it enforced.

---

## [0.6.8] - 2026-06-22

### Fixed

- **RADIUS/NAC's Google Admin (Chromebook) device sync was silently
  no-opping on every run** — it depended on `GOOGLE_SERVICE_ACCOUNT_KEY_PATH`/
  `SUPERADMIN_EMAIL` environment variables that were never set on this
  install, while the DB-backed Google credential (already configured and
  working for Integrations) sat unused. Confirmed live: 0 Chromebooks in
  the RADIUS device list before this fix, 1,319 after.
- RADIUS's three MDM device sources (Mosyle, Snipe-IT, Google Admin) now
  read from the same `integration_devices` table the Integrations page
  uses, instead of independently re-implementing each vendor's API
  field-mapping a second time — eliminates a class of "RADIUS and
  Integrations silently disagree" bugs.
- Snipe-IT assets now capture MAC addresses into `integration_devices`
  (previously never stored there at all).

### Changed

- Network-controller (AP/switch) presence data is no longer treated as a
  RADIUS client-device source at all — it never should have allowed onto
  the network as a user device, only ever provisioned APs/switches
  themselves as RADIUS NAS clients, which is unaffected. Cleaned up 1,017
  unreviewed pending rows this had already created; the 38 devices an
  admin had explicitly approved were preserved.

---

## [0.6.7] - 2026-06-22

### Added

- **Lockdown Browser for tests** — a teacher-initiated lock pinning a
  student's browser to a single test URL (Google Forms today, anything
  else with a direct link tomorrow), with an optional time limit and
  district-wide admin visibility to force a student out if a lockdown
  gets stuck. This is a soft lock: a browser extension can pin the tab,
  close stray tabs/windows, and log escape attempts, but it cannot block
  switching to another application at the OS level the way a native
  kiosk app could. New "Lockdown Tests" page (teachers see their own,
  admins see everyone); start/manage controls added to the Active Lesson
  per-student panel.

---

## [0.6.6] - 2026-06-22

### Added

- **Screen Time tracking** for students — parents have been raising
  concerns about how much screen time their kids get, and there was
  previously no way to even see this. The extension's existing 30-second
  heartbeat now reports `chrome.idle` active/idle/locked state, stitched
  server-side into continuous active-time intervals. New **Screen Time**
  admin page shows active minutes per student over a date range, sorted
  heaviest-first. Recording/reporting only — no limits or enforcement.
  Covers Chromebooks and Macs (same extension, same deployment mechanism);
  iPads are out of scope since Apple's Screen Time APIs deliberately wall
  usage data off from any remote/MDM-level access.
- **Bell Schedule** admin page and **per-teacher device-activity
  reconciliation** — measures how much of each teacher's *scheduled*
  periods their students actually spent active on a device, independent
  of whether a lesson was ever manually started. A nightly job reconciles
  the bell schedule against rosters and screen-time data; results show up
  as a new "Device activity" column on Staff Analytics.

### Fixed

- Staff Analytics' backend query referenced a nonexistent `lessons` table
  and column, meaning the page was erroring on every load.

---

## [0.6.5] - 2026-06-22

### Added

- **Unblock requests submitted via a signed-in account are now
  cryptographically verified**, not just displayed. The admin review queue
  shows a "Verified" vs "Self-reported" badge so staff can tell a real
  Google-account-backed request from a typed name/email at a glance.

---

## [0.6.4] - 2026-06-22

### Added

- **The unblock-request form on the DNS block page now auto-fills from the
  signed-in Google account** when the ClassGuard extension is present,
  instead of requiring a typed name/email every time. Falls back to the
  manual fields unchanged on a personal/unmanaged device.

---

## [0.6.3] - 2026-06-22

### Fixed

- **A domain that doesn't actually resolve (NXDOMAIN/SERVFAIL/unreachable
  upstream) now lands on the block page**, instead of a silent empty
  response that just showed the browser's own generic DNS error. A domain
  that exists but simply has no record of the queried type (e.g. an
  AAAA-only domain queried for A) is correctly left alone — only genuine
  failures are treated this way.

---

## [0.6.2] - 2026-06-22

### Added

- **Safety Evidence Capture: rule-based risk scoring, proactive (non-text)
  screenshot capture, and a real review workflow.** Keyword-matched and
  newly-proactive (image-only content on a high-risk/uncategorized domain)
  screenshots are now scored by category/severity even with no AI
  configured; a risk score of 85+ emails a configurable staff list and
  banners every logged-in admin/teacher in real time. Screenshots now have
  a proper new/in_review/resolved/dismissed workflow with notes, instead
  of a binary reviewed flag. Added a Settings > Safety Alerts panel to
  configure alert email delivery and manage the flagged-keyword list
  (previously only editable via direct SQL). Added the missing self_harm
  category to the content taxonomy.

---

## [0.6.1] - 2026-06-22

### Added

- **"Why?" button on blocked DNS log and browser-history entries.** Shows
  the exact step-by-step reason a domain was blocked (allowlist, lesson/
  penalty mode, allow/deny rules, blocklist, category) plus the student's
  full policy precedence chain, with the tier that actually applied
  clearly marked. Also fixed the schedule-update UI to plainly state when
  a schedule is already active instead of just disabling the button with
  no explanation.

---

## [0.6.0] - 2026-06-22

### Added

- **Direct-IP browsing can now be blocked per policy.** DNS filtering can't
  see a navigation straight to a literal IP address — no DNS query ever
  happens — so this is enforced entirely by the Chrome extension instead.
  New "Block direct-IP browsing" toggle in a policy's Safety Options;
  on-LAN/private IP ranges are always allowed regardless of the setting.

### Fixed

- **Domain and URL-path rules now reject malformed input** when adding them
  to a policy (manual add, CSV bulk import, and GoGuardian import all
  share the same check now). This closes a real correctness gap, not just
  a validation nicety: an invalid URL-path pattern used to make Chrome's
  `declarativeNetRequest` API reject its *entire* rule batch, silently
  disabling every block/allow/lesson/penalty rule for every device under
  that policy. Wildcards (`*.example.com`, `example.com*`) are unaffected.
- **Scheduling/cancelling a software update from a standby node's own UI**
  (rather than the primary's) failed with "cannot execute INSERT in a
  read-only transaction" — that table only exists on the primary's
  writable database, and unlike the rest of the update flow, scheduling
  never relayed through to it. Now it does, regardless of which node's UI
  you're using.
- **HA Nodes page showed a confusing phantom node** named after the
  literal Docker container hostname (identical on every node), and
  separately, **any node with a real TLS certificate permanently showed
  "Slow"** even when perfectly healthy — its own live-status check got
  redirected to HTTPS and failed certificate validation against a bare IP
  address. Both fixed.
- A standby node deliberately never runs the SCEP (VPN enrollment)
  service, but nginx tried to resolve it at startup anyway — meaning any
  standby pulling this update would have its entire web server fail to
  start, not just the SCEP-specific page. Fixed to resolve lazily instead.

---

## [0.5.0] - 2026-06-21

### Added

- **Extension popup shows its own version number and last policy sync
  time**, visible whether signed in or not — lets an admin check a
  device's state at a glance without devtools.

### Fixed

- **A second, independent bug behind "the extension never tracks
  anything"**, found after the 0.4.0 auth fix actually let a real device
  reach the server for the first time: `/extension/auth` was crashing
  with a 500 on every login because `users.last_login_at` — referenced by
  this route and by Staff Analytics' "last login" sort since both were
  written — was never actually added to the schema. Verified live: once
  fixed, the next automatic retry from a real device went from 500 to
  200, and device registration plus real browser-history rows appeared
  for the first time on this deployment.
- Extension icons now use the dedicated shield mark provided for this
  purpose instead of a cropped wordmark, which was illegible at toolbar
  size.
- The popup's logo was invisible against its own header — both are blue,
  so a thin-line-art mark on a same-color background disappeared
  entirely even though it rendered correctly. Given a white backing plate
  so it actually contrasts.

---

## [0.4.0] - 2026-06-21

### Added

- **Automatic HTTP -> HTTPS redirect** once a real Let's Encrypt cert is
  active — previously port 80 and 443 served identical content with no
  redirect at all, even after a real cert was issued.
- **Quick allow-list action on DNS Logs** — blocked rows now have a
  "+ Allow" action that adds the domain to one or more policies' allow
  list directly from the log, instead of needing to find the right policy
  and type the domain in by hand.
- **NTP client visibility** — a new "Devices Polling This Server" table
  shows which devices are actually using ClassGuard's NTP server (chrony),
  fed by a new cron-installed reporter script in the existing deployment
  bundle. Previously the only way to see this was SSHing in and running
  `chronyc clients` by hand.

### Fixed

- **The DNS block page never showed over HTTPS** — port 443 only ever had
  one server block (the admin SPA), so a blocked site's mismatched
  Host/SNI had nowhere to fall through to, unlike port 80. Since nearly
  every real website is HTTPS-only now, almost every blocked-domain visit
  was hitting this gap: students saw ClassGuard's admin login screen
  instead of "Site Blocked." (The browser's certificate warning for the
  mismatched domain is unavoidable without installing a trusted root CA
  fleet-wide, which ClassGuard deliberately doesn't do — this only fixes
  what's shown after clicking through that warning.)
- **The Chrome extension was never actually monitoring any device** — its
  sign-in used an interactive consent prompt on every automatic attempt
  (install, browser startup, and every 1-minute retry). That kind of
  prompt can't display from an unattended background call without a user
  gesture, so every attempt failed silently, forever — no real student
  device had ever successfully authenticated. Switched to silent
  authentication, which works with no prompt at all on a managed device
  already signed into the school Google account.
- Removed the extension popup's "Sign Out" button — a monitored student
  had a one-click way to de-monitor their own device.
- The extension's toolbar icon and popup header showed a generic Chrome
  placeholder / shield emoji, since the manifest never declared any
  icons. Now shows ClassGuard's actual logo.
- A pre-existing Let's Encrypt cert (issued before the redirect feature
  above existed) would have sat in limbo for months before the redirect
  ever activated, since it only backfills on renewal; now backfills on
  every daily check regardless.
- The chrony NTP install script left `systemd-timesyncd` running alongside
  chrony and never actually installed its own client-activity reporter's
  cron job, even though it shipped the script in the same bundle.

---

## [0.3.0] - 2026-06-21

### Added

- **Persisted browser history** — tab-navigation events captured by the
  Chrome extension were only ever shown live on the teacher dashboard, with
  no durable record once the capped Redis stream filled. Now drained to a
  new `browser_history` table (same hypertable/compression/retention shape
  as `dns_logs`) every 5 seconds, with a new admin **Browser History** page
  (filter by student/URL/action/date, teacher-roster-scoped) and a deep
  link from each student's User Detail page next to DNS Logs.
- **Google profile photos** surfaced in the UI — `users.photo_url` was
  already being ingested from Workspace/Classroom sync and SSO login, but
  only ever rendered on Staff Analytics. Now shown (with a letter-circle
  fallback on load error, via a new shared `Avatar` component) on the Users
  list, User Detail, and the live-lesson student grid.
- **HA cluster generalized from 2 nodes to N nodes** — `nodes` now carries
  an explicit `failover_priority` per node instead of a hardcoded
  primary/secondary VRRP priority pair, so any number of servers can
  participate in the same priority-ordered election. Every node generates
  as VRRP `state BACKUP` with `nopreempt` (pure protocol-driven election,
  no hardcoded "MASTER" template); a recovered higher-priority node stays
  demoted until explicitly promoted back. The HA and RADIUS pages now show
  an editable, ranked failover order across every node instead of two fixed
  "primary priority"/"secondary priority" fields.
- **NTP server (chrony)** — ClassGuard's existing NTP page only ever
  monitored external time sources for dashboard health; it never served
  time to anything. Adds a real chrony-based server (every node runs it
  independently, no election needed — redundancy comes from DHCP handing
  out every node's IP), configurable upstream pool and allowed client
  subnets, with a generated config/install-script bundle per node.
- **Filter Simulator can test a specific policy directly** — previously it
  could only resolve the effective policy via the same student/network
  lookup chain real traffic goes through, with no way to check a policy's
  own rules in isolation (e.g. while still drafting one before assigning it
  to anyone). New mode toggle skips resolution and evaluates the chosen
  policy's domain/category/blocklist rules directly.

### Fixed

- DNS engine's TCP path logged the stringified `net.Socket` accessor
  function as a query's `source_ip` instead of the real client address
  (dns2 hands the TCP handler a raw socket, not a `{address, port}` dict
  like UDP gets) — and because that one malformed value poisons the whole
  batch insert, a single TCP-retried query could silently wedge the entire
  `dns_logs` drain for every device, not just the TCP one, until someone
  noticed the repeating error log.
- Kea DHCP had no `allocator` set, silently running Kea's unsafe iterative
  default against a Postgres lease table shared by multiple simultaneous
  HA-node instances with no `libdhcp_ha` hook — per ISC's own shared-lease-
  DB guidance this causes the same address to be double-offered to two
  clients. Set to `random`, which Kea 2.6.2+ (running 2.6.5) supports
  safely for this exact multi-instance setup.

---

## [0.2.0] - 2026-06-21

### Added

- **Integrations → Google Workspace** restructured into sub-tabs (Device &
  Directory Sync, SSO Login, Chrome Extension, YouTube Data API) so the
  three distinct Google credential types (web-app SSO client, Chrome
  Extension OAuth client, service account) aren't mixed together in one
  form anymore. Google Workspace service account JSON, Chrome Extension
  OAuth client ID, and Mosyle admin credentials are now all entered and
  stored from the UI — no more hand-editing `.env` or key files on the host.
- **Extension builds rebuild themselves automatically** — `extension-builder`
  is now a persistent service that polls Settings every ~60s and rebuilds
  whenever the OAuth client ID or public URL changes, instead of needing a
  manual `docker compose run` after every config edit.
- Trusted-app pre-authorization instructions added to the Chrome Extension
  deployment steps, so students aren't shown (and can't decline) a Google
  consent prompt on first run.
- **Devices table pagination** — page-size selector and Prev/Next controls
  plus a search box on Integrations → All Devices, instead of a hard 50-row
  cap with no way to see the rest.
- **Automatic staff/student role detection from Google OU**, configurable
  per-district under Integrations → Google Workspace → Role Mapping by OU
  (longest-matching-OU-prefix wins, e.g. one `/Employees` rule covers every
  staff sub-OU). New users from directory sync or first Google sign-in get
  the right role automatically instead of everyone defaulting to `student`
  — which previously locked every staff member out of the admin app on
  Google SSO login. A role changed manually on the Users page is never
  overwritten by this. Includes a preview table of OUs not yet covered by a
  rule (with live user counts) and an on-demand re-apply action so editing
  the rules doesn't require waiting for the next scheduled sync.
- **SSO login now supports multiple Workspace domains** (comma-separated) —
  needed wherever staff and students are issued accounts on different
  domains/subdomains of the same Workspace tenant.
- **Unified device view** — Integrations → All Devices now shows one row per
  physical device instead of a separate row per integration, merging
  Snipe-IT/Mosyle/Google Chromebook records by serial number and overlaying
  live "on network" status (IP, AP, SSID) from the UniFi controller by MAC
  match. A "Sources" column shows which integrations have a record for each
  device; asset/ownership fields prefer Snipe-IT, technical fields (OS,
  name, model) prefer the MDM that reported them.

### Fixed

- Chrome extension shipped with an empty `oauth2.client_id` — Chrome
  silently refuses to install *any* extension with this (no visible error
  anywhere), which is why force-installed devices never showed the
  extension despite a correct Google Admin Console policy.
- Extension builds were baked from a private LAN IP over plain HTTP;
  Chrome blocks self-hosted (non-Chrome-Web-Store) extension installs and
  updates that aren't served over HTTPS.
- Google Workspace device/directory sync was fully broken: the groups
  upsert didn't match its own partial unique index, the users upsert
  conflicted on a nullable column instead of email, and some Chromebooks'
  TPM data contains raw binary that violates Postgres's `jsonb` NUL-byte
  restriction and silently aborted the sync partway through every run.
- Mosyle device sync was pointed at the wrong product's API entirely
  (Mosyle Business instead of Mosyle Manager, the K-12 product actually in
  use) and assumed a now-deprecated token-only auth mode. Now uses the
  correct API and the required JWT login (admin email/password exchanged
  for a 24h session token).
- Integrations status badges conflated unrelated credentials (e.g. Google
  SSO login vs. the service account needed for directory sync) and shared
  error state between the directory sync and device sync, making
  "configured"/error display misleading for both Google and Mosyle.
- **Google directory sync only ever pulled one Workspace domain** — most
  real student accounts live on a different domain/subdomain than staff, so
  the vast majority of the student body (student count went from 42 to
  2,958 once fixed) was silently never synced at all. Now syncs the whole
  Workspace account (matching how org-unit sync already worked), not just
  one configured domain.
- `/policies/ou-list` (used by both the policy assignment OU picker and the
  new role-mapping UI) only ever showed OUs that already had a synced user
  or existing assignment — most of the real OU tree was invisible. Now
  returns the full OU tree from the last directory sync.

---

## [0.1.0] - 2026-06-20

Bumped MINOR, not PATCH — this release moves ClassGuard from a single-server
deployment to a genuinely working multi-server HA cluster (replication +
failover tested live between two physical servers), alongside several new
policy/integration features.

### Added

- **On/off-campus policy layer** — DNS-level network floor (applies to every
  device on a subnet, regardless of OU) plus OU-level extension policy on
  top, so students and staff can be filtered separately. GoGuardian CSV
  import for migrating existing policies.
- **NAC / RADIUS integrations** — OAuth client-credentials auth for
  Snipe-IT, UniFi controller session caching, RADIUS NAS auto-provisioning
  from MDM/network-controller sources, BYOD policy + Secure LDAP setup
  wizard.
- **Phone directory and DHCP↔IPAM integration** — phone system import,
  device-level DNS tracking across integration sources.
- **Let's Encrypt DNS-01 automation** and a Database Replication status
  panel on the HA page.
- **`install.sh` now doubles as the update path** — re-running it on an
  existing install pulls the latest code and rebuilds only what changed;
  no separate manual `git pull`/`docker compose build` steps.
- **Full HA cluster join, entirely from the UI** — generate an invite on
  the primary, paste the URL + token into the joining node's own "Join a
  Primary Cluster" form. No CLI or SSH access to either server required.
- **One-click-adjacent Postgres streaming replication setup** — the primary
  issues a scoped, rotation-safe replication credential and a dedicated
  replication slot per node; the joining node gets a ready-to-paste script
  that bases-back-up and brings up a real streaming standby.
- **Standbys can now actively serve DNS**, not just sit idle as a cold
  failover spare — query logs from a standby forward to the primary so
  history stays unified regardless of which node answered the query.
- **Real VRRP failover via keepalived** — virtual IP automatically moves to
  whichever node is healthy, with live state (MASTER/BACKUP/FAULT) reported
  back to the Cluster Nodes list. Tested end-to-end on two physical
  servers: stopping the primary handed off the VIP (and the admin UI)
  to the standby within seconds; restarting the primary reclaimed it via
  priority preemption.
- **Settings page** reorganized into tabs.

### Fixed

- Kea's control-socket path and an unsubstituted `DB_PASSWORD` in its config.
- Kea was sharing the app's database, which made `db-init` impossible on
  any fresh install — gave it a dedicated database.
- `install.sh` could die under `set -e` during IP auto-detection on a
  minimal/offline base image, and a first-boot TimescaleDB tuning restart
  could race a naive readiness check.
- `docker-compose.override.yml` was tracked in git and silently forced
  every fresh install into dev mode — untracked it.
- Deployment docs described a PM2/bare-metal setup that no longer exists;
  rewritten to match the real Docker/`install.sh` path.
- A whole cluster of HA bugs found only by actually deploying replication
  and VRRP on two real servers rather than just reviewing the code: a
  partial-unique-index mismatch meant `/join` had never actually
  succeeded for any node; rotating the shared replication credential on
  every join silently broke every other already-connected standby;
  migrations could block `api` from ever starting on a read-only standby;
  the admin UI didn't resolve when reached via the VRRP virtual IP; and
  keepalived's own health-check/notify scripts were calling unreachable
  ports and unauthenticated endpoints.

---

## [0.0.4] - 2026-06-17

### Added

- **Block page branding** — IT admins can customise the "This website is blocked" page from Settings: school logo (drag-and-drop, base64), school name, custom message, contact email, and primary colour with 8 preset swatches. Live preview mirrors the actual block page in real time. Branding is served via public `GET /api/v1/branding` endpoint (5-minute CDN cache) consumed by both the extension and DNS sinkhole page.

- **DNS sinkhole block page** (`frontend/public/blocked-dns.html`) — standalone page served by nginx's `default_server` block when DNS returns the ClassGuard IP for a blocked domain. Fetches branding same-origin (no CORS); applies school logo/colours dynamically. Includes the unblock request button and a subtle "Have an override code?" secondary link.

- **Unblock request workflow** — students and staff can request access to a blocked site directly from the block page. A single visible "Request to unblock this website" button expands an inline reason field. Controlled by the `unblock_requests_who` setting (all / staff / off); extension additionally gates visibility by Google OU. Backend stores requests in `unblock_requests` table with partial unique indexes preventing duplicate pending submissions (409 on re-submit).

- **Admin unblock request workflow** (`/admin/unblock-requests`) — pending / approved / denied tabs; table shows domain, requester name, email, OU, reason, and timestamp. Actions on pending: Approve, + Generate Override Code (opens modal with duration picker and copy button), Deny with optional note. Sidebar nav badge shows pending count, refreshes every 60 seconds.

- **Override codes** — admins generate time-limited 8-character codes (charset excludes `0/O/1/I/L` for readability) that bypass a policy block for a specific domain. CIPA-floor categories (`adult`, `violence`, `weapons`, `gambling`, `drugs_alcohol`, `hate_speech`, `phishing`, `malware`) are blocked from override at generation time. Code is marked used on first verification; Redis key `classguard:override:{ip}:{domain}` with TTL drives DNS resolver Step 6.5. Extension stores active overrides in `chrome.storage.local` (`cg_overrides`) and re-applies them on every policy sync via `buildRules()`.

- **YouTube video rules** — per-policy allow/block list for individual YouTube videos. Search by URL or 11-character video ID; fetches title, thumbnail, channel, and category from YouTube Data API v3 before adding. Policy editor YouTube tab now has a Video Rules panel alongside channel and category controls.

- **Policy filter simulator** (`/admin/policy-simulator`) — enter a domain or URL to see exactly which policy would apply, which rule matched, and why, across all active policies and OUs.

- **Staff analytics** (`/admin/staff-analytics`) — per-teacher breakdown of lesson activity: lessons run, total lesson time, penalty box usage, and class engagement metrics over selectable time windows.

- **Screenshot capture** — extension content script scans page text for configurable blocked keywords; on match the service worker calls `chrome.tabs.captureVisibleTab()` and POSTs to `/api/v1/extension/screenshot`. Teachers can also request live screenshots via Socket.io push. Optional AI vision analysis (Claude / OpenAI) flags screenshots by category. Admin review UI at `/admin/screenshots`.

- **Managed Chrome extension** (GoGuardian deployment model) — server URL and Google Client ID read from `chrome.storage.managed` at runtime; no per-school rebuild required. `managed_schema.json` ships with the extension. Settings page generates ready-to-paste Google Admin policy JSON.

- **FreeRADIUS / NAC integration** — MAB for device authentication, EAP-TTLS/PAP for user authentication against Google Secure LDAP (fixes Android MSCHAPv2 incompatibility). Device status: `approved` / `blocked` / `pending`. VRRP/Keepalived HA config generated from the UI with downloadable `keepalived.conf` bundle.

- **Multi-source device tracking** — each device shows source badges for every system it appears in (Mosyle, Snipe-IT, Google Admin, network controllers). Deprovisioning flow: removal from all MDM sources demotes device to `pending`; `blocked` is never auto-changed.

- **AI domain classification** — privacy-first (only bare domain sent, no PII). Supports Anthropic Claude (Haiku default), OpenAI-compatible APIs, and local Ollama. 30-day DB cache. Admin UI with on-demand classify, batch, and stats.

- **Network infrastructure** — UniFi, Meraki, Aruba, and Ruckus controller adapters with a factory-pattern vendor abstraction. Multiple controllers per vendor. Clients, access points (with client count + RSSI), and DNS forward zones (Windows AD split-horizon) tabs.

- **Roster sync** — Google Classroom (courses, rosters, profiles via service account) and OneRoster 1.1 (OAuth2 client credentials, Infinite Campus token URL pattern). Multi-source SIS support. `RosterPage.jsx` with per-source sync, test-connection, and course map table.

- **HA cluster invite workflow** — admins click "+ Add Server", choose a role, and get a single-use 7-day invite token with a copy-able `docker compose` command. New server calls `POST /api/v1/ha/join` with the token and self-registers. Pending invites listed with revoke button. `NODE_ID` and `hostname` now stable in `docker-compose.yml` to prevent phantom node accumulation.

- **DNS records management** (`/admin/dns/records`) — internal DNS record CRUD (A, AAAA, CNAME, MX, TXT, SRV) served by the ClassGuard DNS engine.

- **Full IPAM** — sections, VRFs, VLANs, locations, nested subnets (IPv4/IPv6), BGP prefixes, NAT rules. ISC Kea 2.6 integration for live lease data, subnet utilisation bars, reservation CSV import, force-expire leases, HA status widget.

- **Integration hub** — Zammad (ticketing), Mosyle MDM, Snipe-IT asset management, Google Admin Chromebook sync, and PHPiPAM import wizard. `integration_devices` unified table with per-source badges.

### Fixed

- **HA phantom nodes** (migration 025) — `registerSelf()` referenced a non-existent `node_id` column; `ON CONFLICT` silently fell back to plain `INSERT`, creating one row per Docker container restart (19 accumulated). Fixed: added `node_id` column, deleted phantom rows, set stable `NODE_ID=classguard-1` and `hostname=classguard-api` in `docker-compose.yml`.

- **Migration 024 immutable function** — `override_codes_code_active_idx` originally included `expires_at > NOW()` in the partial index predicate; `NOW()` is not `IMMUTABLE`. Fixed by moving the expiry check to query time.

---

## [0.0.1] - 2026-06-15

### Added
- Initial project specification (`imageref/ClassGuard-Specification.md`) covering:
  - Project goals, non-goals, and architecture overview
  - Full tech stack selection (Node.js, PostgreSQL, Redis, dns2, React, ISC Kea)
  - Feature specifications: Admin Console, Teacher Dashboard, Google Workspace integration,
    DNS filtering engine, policy engine, Chrome extension (MV3), iPad/macOS coverage
  - Complete PostgreSQL database schema
  - High-level API surface (REST + WebSocket events)
  - GitHub repository structure
  - Ubuntu server bootstrap script
  - Phased build plan with AI prompts for Phases 1–10
  - High availability and scalability design (multi-node DNS, Redis Sentinel, PostgreSQL streaming replica)
  - DHCP management via ISC Kea 2.x (subnets, reservations, active lease viewer, HA hot-standby)
  - Docker deployment architecture (7-container compose stack with health checks)
- `VERSION` file
- `CHANGELOG.md` (this file)
- `README.md` with project overview and quick-start reference
- `.gitignore` for Node.js, environment files, build artifacts, and secrets
- GitHub Actions CI workflow skeleton

---

<!-- Links updated each release -->
[Unreleased]: https://github.com/manderson20/classguard/compare/v0.1.0...HEAD
[0.1.0]: https://github.com/manderson20/classguard/compare/v0.0.4...v0.1.0
[0.0.4]: https://github.com/manderson20/classguard/compare/v0.0.1...v0.0.4
[0.0.1]: https://github.com/manderson20/classguard/releases/tag/v0.0.1
