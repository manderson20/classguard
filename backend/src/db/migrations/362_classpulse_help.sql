-- The ClassPulse help article, rewritten for answers on the slide, lessons that
-- open by themselves in a class, and practice runs. In an article that the
-- school changed itself, only the sentence that is no longer true changes.
UPDATE kb_articles SET content = $md$Interactive lessons. Students answer on their own devices while you teach, and you see the answers as they come in.

**Make a lesson.** Open **Lesson Library** and click **New Lesson**. **Add Slide** makes a new slide, or brings in a Google Slides deck as pictures and leaves your deck unchanged. Everything saves by itself. Teacher notes are never shown to students. Set the status to **Published** when it's ready.

**Add a question to a slide**

| Question | What students do |
|---|---|
| **Draw** | Draw and write on the slide |
| **Drag** | Put markers on the slide |
| **Number** | Type a number |
| **Multiple Choice**, **True / False** | Choose the right answer |
| **Poll** | Choose, without a right answer |
| **Short Answer**, **Exit Ticket** | Write a few words |

Set the right answer and the points if you want the answers checked. For a number you can allow a margin. For a short answer, list every spelling that counts. Students never see the right answer.

**Practice first.** Click **Practice** in the lesson. You see your page and a student's page side by side, and a few made-up students answer too. Nothing is saved, and no student's device opens anything. It also warns you when a website on your slides is blocked for your students.

**Teach it in your class**
1. Start your class, and open **ClassPulse** on the live class page.
2. Click **Start** beside the lesson, and choose what students can use. It opens by itself on every student's device, without a code. That also works when your filter allows only a few websites, and for students who arrive late.

| Students can use | What happens |
|---|---|
| **Lesson Only** | Everything else in Chrome is locked |
| **Lesson and These Websites** | Only the lesson and the websites you choose open, such as an online textbook or Google Docs for notes. Use one of your filters, or type them. This takes the place of the class's filter until the lesson is over |
| **Open as a Tab** | Students may use other tabs, with the class's own filter |

You can change it during the lesson with the button that shows your choice, and ClassGuard remembers it for the next time. It also counts for students who arrive late, and it ends with the lesson. What your school blocks stays blocked.

You can also start a lesson from **ClassPulse** or the **Lesson Library**. If the class isn't in session yet, it starts too.

3. Move through the slides. Students see the same one you're on, and can raise a hand for help.
4. **Show to Class** opens a page for the classroom display screen. Names are never on it. Drawings are on it only after you click **Show on the Class Screen**, and you can hide an answer first.

**Write on the slide.** Click **Write on the Slide** while you teach, and draw with a mouse, a finger or an Apple Pencil. Touching the slide with the Pencil starts it too. Students and the classroom display screen see every line right away, and it stays on that slide until you clear it. To write from an iPad while a computer shows the slides, open the lesson on the iPad, and **Show to Class** on the computer.

**See who is there.** **In the Lesson** shows who is on another tab, and which one. **Not in the Lesson** lists the students who didn't open it. **Bring Back** beside a name puts the lesson in front of that student again. Students in the Penalty Box or in a lockdown test don't get the lesson.

The lesson ends when you end it, when the class ends, or when you start another one in the same class. The results are in the class, under **ClassPulse**.

**Let Someone Else Join** shows a code, for an iPad or a device without ClassGuard.

**Without a class.** Choose **No Class** when you start. Students go to **/pulse** on your ClassGuard address and type the code, or open the link. They sign in with their school account, so answers are saved under their names. On a Mac or PC, students answer in Chrome.

**On an iPad.** Teachers and students can use every ClassPulse page in Safari, by touch or with an Apple Pencil, and with two apps side by side. Once the Pencil is used, a hand that rests on the screen doesn't draw. A lesson doesn't open by itself on an iPad, and ClassGuard can't keep an iPad on it: students go to **/pulse** and type the code from **Let Someone Else Join**.

**Pulse Score** combines how many students answered (40%), how many were right (40%) and how many stayed on the lesson (20%).

**Organize and share.** Use folders and tags in the library. The **⋯** button at the end of a lesson's row holds the rest: **Duplicate**, **Move to Folder**, **Archive**, **Delete**, and **Share with Staff**, which lets one person or all staff see and copy the lesson.

**For admins.** **ClassPulse** under **Policies & Safety** sets how long answers are kept (90 days to start with), whether teachers can share lessons, and whether students can draw.$md$,
  content_version = '0.81.0', updated_at = NOW()
WHERE slug = 'classpulse' AND md5(content) = '418edf6530edfcc351fdf8ae547689fe';

UPDATE kb_articles SET content = replace(content, 'Drawing answers are planned, but don''t work yet.', 'You can also turn off drawing there.'),
  content_version = '0.81.0', updated_at = NOW()
WHERE slug = 'classpulse' AND position('Drawing answers are planned, but don''t work yet.' IN content) > 0;
