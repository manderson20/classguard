-- The new My Classes and class page. Only updated while the article still has
-- the shipped text.

UPDATE kb_articles SET content_version = '0.62.0', updated_at = NOW(),
  content = $kb$Your classes and live class sessions: start a class, see what students are browsing, restrict or lock their browsers, and review past sessions.

**My Classes.** One card per class. A class that is going on has a green border and **In session**, with the time it ends, **View Class** and **End Class**. The card also shows how many students use a Chromebook or a MacBook, from the past 30 days. **Sort by** orders the cards, and the page remembers your choice.

**Starting a class.** On the card, choose when it ends and which filter students get, then click **Start Class**. The card keeps your choices for next time.
- **Ends** — **At the bell** is there while one of the school's periods is going on. You can also choose a number of minutes, or **When I end it**.
- **Filter** — **School filtering only** means you just watch. Or pick one of your filters, one shared with you, or a school filter (see **My Filters**). **List websites now** allows or blocks websites for this one class, without saving a filter.

The class's own page does the same under **Start a Class**, where you can also name the session. While a class is going on, **Change when it ends** is there too.

**The strip along the top** of the classroom pages shows the class that is in session, your next class today, and **Search my students**. Click a class under a student's name to open it.

**Check a Website** tells you before class whether a website opens for your students, and if not, whether the school or your filter blocks it, and for whom.

**Import from Google Classroom** lists the classes you teach there. Pick the ones you want. Their students come along, and ClassGuard brings changes over every night. If it says Google Classroom isn't connected, ask your administrator.

**A class's page.**
- **Sessions** — past sessions with their length, filter, how many students were active and how many websites were blocked. **View Session** shows every student's browsing during it. Click a **Blocked** entry to see why.
- **Students** — each student, the device they used last, the site they're on right now, and **Restrict** / **Release** for **Penalty Box**.
- **Student Groups** — put students in groups, such as lab tables. Only the teachers of the class see them.
- **Teachers** — add a co-teacher.
- **Settings** — check a website, ask for blurred pictures, and combine or archive the class.

**Administrators** get the same pages. **Classes** in the Admin menu opens them too. People whose role lets them see every class start with the classes they teach, and choose **All classes** under **Show** for the rest, with a search by class or teacher. Starting and changing a class they don't teach needs the "Classroom tools for any class" permission.

**Co-teachers.** Under **Teachers**, search for a staff member and click their name. The class then shows under their My Classes too. They can start and watch it and help its students, as you can. Only the main teacher, or an administrator with every class, can add teachers, or archive or combine the class. A co-teacher can take themselves off with **Leave**. Adding co-teachers needs the "Co-teachers" permission.

**Combining two classes**, such as two sections in one room. Under **Settings**, click **Combine** and pick the other class. Its students join this one and it moves to **Archived**. When its roster changes, the change shows here as well, after the next roster sync. **Separate** takes the two apart again.

**Archiving a class.** It leaves your list, can't be started and doesn't start by itself. Its past sessions stay. Find it under **Archived** and click **Bring Back** to use it again. A class that leaves the school's roster goes there by itself.

**Starting with the bell schedule.** When the class has a period, tick **Start by itself with the bell schedule** on its page. A session with school filtering only then starts when that period begins, unless one is already going on, and ends when the period ends. You can pick a filter during class.

**Making a class by hand.** Useful for testing, or for a group that isn't in your roster source. It needs the **All classes** permission with Edit. Click **New Class**, name it and pick the teacher. Then click **+ Add students** under **Students** on the class's page and paste their email addresses, or rows from a spreadsheet that contain them. ClassGuard lists any address it couldn't add. Students must already be in ClassGuard, so run the Google sync first for new accounts. **Remove** takes a student out of the class without deleting the account. A student who is still in the class in Google Classroom or your SIS comes back at the next roster sync.

A website your filter closes shows **Website Not Allowed During Lesson**. Websites your school blocks stay blocked, whatever your filter says.

**During class.** The **Filter** button changes what students can use right away. Each student's card shows their current site (or **Blocked:** and the reason), with **Lock** / **Unlock**, **Open Tab**, **Open URL…**, **Close Tab**, **Full Screen**, **History** (this session only) and **Test URL** (would this site be blocked for this student?). Tick cards' checkboxes to select students for:
- **Chat** — one student opens a private chat; several offers **Message each privately** or **Start group discussion**. Attach files (up to 25 MB) with 📎; students reply from their browser.
- **Lockdown Test** — lock the selected students to one page, optionally for a number of minutes. Their cards show **Locked test**, escape attempts, and **End**. See **Lockdown Tests**.

**Lock All** / **Unlock All** locks everyone in the class, or only the students you ticked. It leaves out staff.

**Macs with the ClassGuard app** (version 0.5.0 or newer). A card says **Lock Mac** when the app is running.
- **Lock** then covers the whole Mac, not only Chrome. The student's work stays open. The Mac unlocks when you click **Unlock** or end the class, and by itself after 2 hours.
- **Block Apps** closes an app and keeps it closed for as long as you choose, up to 4 hours, or until you end the class. It's for the whole class, or for the students you ticked. The student is asked to save first. Pick from the apps that are open now or were used in the last 30 days.
- **Show Screens** and **Live View** show the whole Mac screen instead of only the Chrome tab. This needs the Screen Recording permission on the Mac.

These never apply to Macs assigned to staff, to Macs marked **Never cover** under **Device Fleet > Mac App**, or while an administrator of the Mac is signed in (unless your school covers those too).

**The lock screen** shows the student your name and your message, in Chrome and on a Mac. Its only button is **Teacher Override**: click it, type your own override code and press Return. That ends this one lock, on all the student's devices and on this page. Your code works on any student's device, so you can help in another teacher's class. Find it under **Classroom > My Override Code** (see **Staff Override Codes**).

The toolbar also has **Launch Lesson** (a published ClassPulse lesson), **Pick Student** (random, no repeats until everyone's had a turn), **Share Screen** (shows your screen in a small panel on students' pages) and **End Class**. Raised hands appear in a yellow banner — click a name to open that student's Live View.

**Show Screens** (a toggle, remembered per browser) adds a live thumbnail of each student's screen to their card, refreshed every few seconds. Click a thumbnail (or **Full Screen**) to open the enlarged **Live View**, refreshed about every 1.5 seconds, with **Lock**, **Unlock**, **Close Current Tab**, **Open URL** and **Message** controls, the student's **open tabs** (each can be closed individually), and their browsing history for the current class. Opening a student's screen is recorded in **Device View Audit**.

**Ending class.** **End Class** ends the filter, unlocks locked screens and allows blocked Mac apps again. It doesn't release **Penalty Box** or end a **Lockdown Test** — end those separately. Otherwise a class ends at the time you chose, or at the bell if it started by itself.

**Good to know.**
- Activity, screens and controls need the student's device online with the ClassGuard extension. The **online** count only includes students who've browsed since you opened the page.
- A student in **Penalty Box** stays restricted during class; they don't get the websites your filter allows.
- A card's **Lock** / **Unlock** shows the student's real lock state, even after you reload the page.$kb$
WHERE slug = 'my-classes' AND md5(content) = 'fec5cba1849faa1e0ecfa345a89bb791';

UPDATE kb_articles SET content_version = '0.62.0', updated_at = NOW(),
  content = replace(content, 'Click **Start Class**, choose **Use a filter** and pick one. During class, the **Filter** button changes it right away. **Just for this class** takes a list of websites without saving it.',
    'On **My Classes**, pick it under **Filter** on the class''s card and click **Start Class**. **List websites now** takes a list of websites without saving it. During class, the **Filter** button changes it right away.')
WHERE slug = 'my-filters' AND content LIKE '%choose **Use a filter** and pick one. During class%';

UPDATE kb_articles SET content_version = '0.62.0', updated_at = NOW(), content = replace(content, '**+ New class**', '**New Class**')
WHERE slug = 'roster-sync' AND content LIKE '%**+ New class**%';
