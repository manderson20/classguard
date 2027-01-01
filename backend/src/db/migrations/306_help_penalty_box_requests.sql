-- Teachers request the Penalty Box, and an administrator decides (v0.73.0).
-- Only replaces text that ClassGuard shipped.
UPDATE kb_articles SET content_version = '0.73.0', updated_at = NOW(), content =
  $kb$The Penalty Box blocks a student's web browsing until someone releases them. It's a behavioral step, separate from **Lockdown Tests**. Teachers request it. An administrator decides, and releases the student.

**What the student sees.**
- Every website is blocked. The student sees a page titled **Your Internet Access Is Restricted** that tells them to see their teacher. Pages that were already open are covered by it until the student is released, and keep what was typed on them.
- Google sign-in pages still work, so the student can still sign in to their account. On the school network, outside Chrome, websites on the District Allow List marked **Stays Open in Lessons** also stay open.
- The ClassGuard browser extension shows the student's status as **Restricted**.
- The student isn't told about a request that is waiting or was declined.

**Requesting it.**
1. In the live class, open the student's menu (the three dots) and click **Request Penalty Box**. For several students, select them and use **More Actions**. The button is also in each row of **Students** on the class page.
2. Enter a reason and click **Send Request**.
3. The answer appears in the live class, and under **Your Requests** on the **Penalty Box** page for 7 days. While a request waits, **Cancel Request** takes it back.

The button is grayed out while the student is already in the Penalty Box, or while a request for them is waiting, also one from another teacher. You can only ask for students in your own classes, and never for staff or for people in a Google OU that is set to never lock.

**Answering a request.**
- People with the "Penalty Box Requests" permission (Edit) see a line at the top of ClassGuard when a request comes in. The menu shows how many are waiting.
- On the **Penalty Box** page, click **Approve** to put the student in, or **Decline**. With **Decline** you can add a message for the teacher.
- There's no timer. The student stays in, across class periods and days, until someone releases them.

**Releasing a student.** Administrators click **Release** on the **Penalty Box** page or the class page, or **Release from Penalty Box** in the live class. Normal filtering comes back right away. Teachers ask an administrator.

**Opening one site.** **Request Site Access** on the **Penalty Box** page asks for one site for a student who is in it. The request appears under **Unblock Requests**, marked **Penalty Box**. Once it's approved, the student can open that site until they're released.

**Permissions** (**System > Roles & Permissions**).
- **Penalty Box:** see which students are in it. Teachers see their own students.
- **Request Penalty Box:** ask for a student, or for a site for a student who is in it. The Teacher role has it.
- **Release from Penalty Box:** the Admin role has it. The Teacher role doesn't. Add it if your teachers should release their own students.
- **Put in Penalty Box:** put a student in without asking. The Teacher role doesn't have it. Add it if your teachers should decide themselves.
- **Penalty Box Requests:** see and answer requests, for every student. The Admin role has it.

**Tests and classes.**
- A lockdown test takes priority over the Penalty Box. During the test the student can reach the test page. When the test ends, the Penalty Box applies again.
- The Penalty Box takes priority over the filter of a class. The student can't reach the websites that filter allows, only sites approved through **Request Site Access**.$kb$
WHERE slug = 'penalty-box' AND md5(content) = '82fe74623083829eaac0fe24fe964bbe';

UPDATE kb_articles SET content_version = '0.73.0', updated_at = NOW(), content = replace(replace(content,
  'and **Restrict** / **Release** for **Penalty Box**.', 'and **Request Penalty Box** (see **Penalty Box**).'),
  '**Take Screenshots** and **Penalty Box**.', '**Take Screenshots** and **Request Penalty Box** (see **Penalty Box**).')
WHERE slug = 'my-classes' AND (strpos(content, 'and **Restrict** / **Release** for **Penalty Box**.') > 0
  OR strpos(content, '**Take Screenshots** and **Penalty Box**.') > 0);

UPDATE kb_articles SET content_version = '0.73.0', updated_at = NOW(), content = replace(content,
  'lessons started and Penalty Box use.', 'lessons started, and the students they requested or put in the Penalty Box.')
WHERE slug = 'staff-analytics' AND strpos(content, 'lessons started and Penalty Box use.') > 0;
