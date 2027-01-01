-- The new live class page. Only updated while an article still has the shipped text.

UPDATE kb_articles SET content_version = '0.63.0', updated_at = NOW(),
  content = left(content, strpos(content, '**During class.**') - 1) || $kb$**During class.** The live class page shows every student with their screen, full name and device. **Ends** at the top right is when the class ends. **Change Time** moves it.

Each card tells you what needs you:
- **Raised a hand.** Click **Done** when you have helped.
- **Blocked by the school.** Click **Request Unblock** to ask for the website, for the whole class or only that student. An administrator decides. You see the answer on this page, and an approved website is added to the class. Asking needs the "Ask for an unblock" permission.
- **Blocked by your filter.** Click **Allow in Class** to let the website through for everyone, until the class ends. Your saved filter doesn't change. If the school blocks it too, you can ask for an unblock from there.
- **Off task.** The student is on a game, video, social media, shopping or similar website that your class doesn't list. Turn this off with **Off-task alerts**.

Under the bar, show only the students who need attention, are off task, raised a hand or aren't online, or one of your student groups. **Size** makes the screens larger or smaller, or hides them. The page remembers the order and the size.

**The bar with buttons** is for the whole class, or for the students you tick.
- **Open Tab** and **Close Tab**. Closing a tab closes the page the student is looking at.
- **Lock** covers the screen. It leaves out staff.
- **Change Filter** gives the class another filter right away. With students ticked, only they get it, until the class ends. Their cards show its name, and **Back to the Class's Filter** in the card's menu undoes it. Picking a new filter for the whole class also replaces theirs. Mac apps are blocked for the class, not by a filter for some students.
- **Message** opens a private chat with one student. With more, send each a private message or start a group discussion.
- **Block Apps** closes apps on Macs.
- **More Actions** has **Lockdown Test** (see **Lockdown Tests**), **Pick a Student** (random, no repeats until everyone had a turn), **Share My Screen** (in a small panel on students' pages), **Take Screenshots** and **Penalty Box**.

The **…** menu on a card does the same for one student. It also has **History in This Class** and **Check a Website**, which tells you whether a website opens for that student and why.

**View Screen**, or a click on the picture, opens the large **Live View** with the student's open tabs, which you can close one by one. Opening a student's screen is recorded in **Device View Audit**, and so are the small screens on this page.

**The other tabs**
- **Timelines** shows which websites each student used during this class. Blocked ones are red.
- **Screenshots** has the ones taken during this class.
- **Chat** has your conversations with these students. Attach files up to 25 MB. With **Student chat** off, students can read but can't write back.
- **ClassPulse** starts a published lesson.

**Macs with the ClassGuard app** (version 0.5.0 or newer).
- **Lock** then covers the whole Mac, not only Chrome. The student's work stays open. The Mac unlocks when you click **Unlock** or end the class, and by itself after 2 hours.
- **Block Apps** closes an app and keeps it closed for as long as you choose, up to 4 hours, or until you end the class. The student is asked to save first. Pick from the apps that are open now or were used in the last 30 days.
- The screen is the whole Mac screen instead of only the Chrome tab. This needs the Screen Recording permission on the Mac.

These never apply to Macs assigned to staff, to Macs marked **Never cover** under **Device Fleet > Mac App**, or while an administrator of the Mac is signed in (unless your school covers those too).

**The lock screen** shows the student your name and your message, in Chrome and on a Mac. Its only button is **Teacher Override**: click it, type your own override code and press Return. That ends this one lock, on all the student's devices and on this page. Your code works on any student's device, so you can help in another teacher's class. Find it under **Classroom > My Override Code** (see **Staff Override Codes**).

**Ending class.** **End Class** ends the filter, unlocks locked screens and allows blocked Mac apps again. It doesn't release **Penalty Box** or end a **Lockdown Test**, so end those separately. Otherwise a class ends at the time you chose, or at the bell if it started by itself.

**Good to know.**
- Screens and controls need the student's device online with the ClassGuard extension. A student counts as not online 2 minutes after their device was last heard from.
- A student in **Penalty Box** stays restricted during class. They don't get the websites your filter allows.$kb$
WHERE slug = 'my-classes' AND md5(content) = 'dd77dc42b0293a6f76d16054bbedc55c';

UPDATE kb_articles SET content_version = '0.63.0', updated_at = NOW(),
  content = replace(replace(replace(content,
    'During a class whose filter allows only some websites, it opens if the teacher''s filter lists it.',
    'A request a teacher made from a class also adds the website to that class while it is going on. In other classes whose filter allows only some websites, it opens if the teacher''s filter lists it.'),
    'The reason you enter isn''t shown to the student.',
    'The reason you enter isn''t shown to the student. A teacher who asked from a class does see it.'),
    '**Who can ask.**',
    '**From a class.** Teachers can ask while a class is going on, from a student''s card, for the class or for one student. The request shows which. They see your answer on their page right away.' || E'\n\n' || '**Who can ask.**')
WHERE slug = 'unblock-requests' AND content LIKE '%The reason you enter isn''t shown to the student.%' AND content LIKE '%**Who can ask.**%'
  AND content NOT LIKE '%**From a class.**%';

UPDATE kb_articles SET content_version = '0.63.0', updated_at = NOW(),
  content = replace(replace(content,
    'On the **Active Lesson** page, select the students (or none for the whole class), click **Lockdown Test**,',
    'On the live class page, select the students (or none for the whole class), click **More Actions**, then **Lockdown Test**,'),
    'clicks **End** on the student''s card', 'clicks **End Test** on the student''s card')
WHERE slug = 'lockdown-tests' AND md5(content) = '4c6747726e3a4fec11975c07b0827660';

UPDATE kb_articles SET content_version = '0.63.0', updated_at = NOW(),
  content = replace(content, 'or with **Launch Lesson** in a running class.', 'or under **ClassPulse** on the live class page.')
WHERE slug = 'classpulse' AND content LIKE '%or with **Launch Lesson** in a running class.%';
