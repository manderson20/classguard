-- Filters can block, open websites, limit tabs, block Mac apps and be shared.
-- Each article is only updated while it still has the shipped text.

UPDATE kb_articles SET content_version = '0.59.0', updated_at = NOW(), page_paths = '{/filters,/admin/school-filters}',
  content = $kb$**My Filters** is where you set up what students can use during class. You make a filter once and can use it in any class you teach, for Chromebooks and MacBooks together.

**Making a filter.** Click **New Filter**, give it a name and choose what it does:
- **Allow only these websites** — everything else is blocked during class. A website covers its parts: `google.com` also allows `docs.google.com`.
- **Block these websites** — everything else follows school filtering. You can also block kinds of websites, such as games.

With either one you can also:
- **Open websites for everyone when class starts.** A full address opens that page. A student who arrives late gets them too.
- **Limit how many tabs a student can have open.** Tabs that are already open stay, so nobody loses work. A new one over the limit closes, and the student sees why.
- **Block Mac apps.** They close on MacBooks with the ClassGuard app, and open again when class ends. Your role needs the "Device controls" permission.

**What students will get**, beside the filter, sums it up. A website in yellow is one your school blocks.

**School blocks always win.** A website your school blocks stays blocked, even if it's on your list. Once your school opens it for your students, it works in your class too, as long as it's on your list. Websites your school always allows stay open in every class.

**Sharing.** Click **Share** and add a teacher, or a group such as a department.
- **Can use and copy** — they use your filter in their classes and always get your latest version.
- **Can also change it** — they can edit it too. Only you can share it further or delete it.
- **Copy** makes their own, which stays as it is when you change yours.
- **Suggest as a school filter** asks an administrator to add it for every teacher.

Until you share a filter, only you see it.

**Importing and exporting.** **Export** saves one filter as a file, and **Export All** saves all of yours. **Import** adds the filters in such a file to yours. Use it to keep a copy, or to send filters to a teacher in another district.

**Using a filter in class.** Click **Start Class**, choose **Use a filter** and pick one. During class, the **Filter** button changes it right away. **Just for this class** takes a list of websites without saving it.

**School Filters** (for administrators, under **Policies & Safety**). Make filters every teacher can use, and add or decline the ones teachers suggest. Adding one makes a copy, so the teacher's own filter stays theirs.

**Good to know.**
- A class keeps the filter as it was when you picked it. Changing or deleting the filter doesn't change a class that's already running.
- Opening websites, the tab limit and blocking kinds of websites away from school need an up-to-date ClassGuard extension, which Chrome updates by itself.
- After you **End Class**, students go back to school filtering.
- You can have up to 100 filters, with up to 200 websites in each.$kb$
WHERE slug = 'my-filters' AND md5(content) = '8a7741ae06e734ac7c6d26d67d0effc4';

UPDATE kb_articles SET content_version = '0.59.0', updated_at = NOW(),
  content = replace(replace(replace(replace(replace(content,
  $kb$A **Monitor only** session then starts by itself when that period begins (unless one is already running) and ends by itself when the period ends. You can switch it to **Focus** during class.$kb$,
  $kb$A session with school filtering only then starts by itself when that period begins (unless one is already running) and ends by itself when the period ends. You can pick a filter during class.$kb$),
  $kb$optionally name the session, and pick a mode:
- **Monitor only** — students keep their normal school filtering; you just watch.
- **Focus** — students can reach only the websites you list; anything else shows **Website Not Allowed During Lesson**. An empty list blocks all browsing. Use **Quick add**, one of **My scenes** (saved lists from **My Filters**), or **Save this site list as a scene for reuse**.$kb$,
  $kb$optionally name the session, and choose what students can use:
- **School filtering only** — students keep their normal school filtering; you just watch.
- **Use a filter** — one of yours, one shared with you, or a school filter. See **My Filters**.
- **Just for this class** — list websites to allow or to block, without saving them.

A website your filter closes shows **Website Not Allowed During Lesson**. Websites your school blocks stay blocked, whatever your filter says.$kb$),
  $kb$The **Monitoring** / **Focus** button changes mode or sites instantly.$kb$,
  $kb$The **Filter** button changes what students can use right away.$kb$),
  $kb$**End Class** lifts Focus restrictions,$kb$, $kb$**End Class** ends the filter,$kb$),
  $kb$stays restricted during a **Focus** class; they don't get the class's allowed sites.$kb$,
  $kb$stays restricted during class; they don't get the websites your filter allows.$kb$)
WHERE slug = 'my-classes' AND md5(content) = '58455e57dfe33c49a2cc6700eb70b658';

UPDATE kb_articles SET content_version = '0.59.0', updated_at = NOW(),
  content = replace(content, $kb$It stays closed during a Focus lesson, the Penalty Box or a lockdown test.$kb$,
  $kb$During a class whose filter allows only some websites, it opens if the teacher's filter lists it. It stays closed during the Penalty Box or a lockdown test.$kb$)
WHERE slug = 'unblock-requests' AND content LIKE '%It stays closed during a Focus lesson, the Penalty Box or a lockdown test.%';

UPDATE kb_articles SET content_version = '0.59.0', updated_at = NOW(),
  content = replace(content, $kb$A running **Focus** lesson, the **Penalty Box** and a lockdown test come before all of these.$kb$,
  $kb$A filter a teacher uses in class adds its own limits on top, and never opens what the policy blocks. The **Penalty Box** and a lockdown test come before all of these.$kb$)
WHERE slug = 'policies' AND strpos(content, 'A running **Focus** lesson, the **Penalty Box** and a lockdown test come before all of these.') > 0;

UPDATE kb_articles SET content_version = '0.59.0', updated_at = NOW(),
  content = replace(content, $kb$The Penalty Box takes priority over a class in **Focus** mode: a restricted student stays restricted during Focus classes too, and can't reach the class's allowed sites$kb$,
  $kb$The Penalty Box takes priority over the filter of a class: a restricted student stays restricted during class too, and can't reach the websites the filter allows$kb$)
WHERE slug = 'penalty-box' AND md5(content) = '00050215acb68e6d7407337bfc185457';

UPDATE kb_articles SET content_version = '0.59.0', updated_at = NOW(),
  content = replace(content, $kb$**Focus, the penalty box,$kb$, $kb$**Class filters that allow only some websites, the penalty box,$kb$)
WHERE slug = 'mac-app' AND md5(content) = '188cdc56ef48bd6438b33e1631a8e91d';
