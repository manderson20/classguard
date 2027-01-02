-- Help for the Staff Filter page.
INSERT INTO kb_articles (slug, title, category, content, page_paths, content_version) VALUES (
  'staff-filter', 'Staff Filter', 'Policies & Safety',
  $kb$The staff filter blocks sites in Chrome when a school computer is away from school. At school, the network filter covers everyone. It is off until you turn it on.

**Set it up**
1. In Google Admin, install the ClassHawk extension for the organizational units your staff are in, the same way as for students.
2. Under **Policies & Safety > Staff Filter > School Computers**, download the file for Macs or Windows PCs and send it to the school's staff computers. Chromebooks need nothing.
3. On the **Filter** tab, choose categories. The adult category is always blocked. Everything you don't choose stays open. Student policies never apply to staff.
4. Under **Sites**, block a site for all staff, or keep one open whatever its category.
5. Tell your staff, then click **Turn On**. Chrome follows within about a minute.

**Who counts as staff.** Every account that isn't a student, administrators included.

**What it never does.** No lock screens, Penalty Box, lessons, lockdown tests or Live View for staff. The filter doesn't save what they open: blocked pages are only counted per day, without names or sites. Website lookups on the school network are still logged for every device, and AI chats of staff follow their own switch.

**When someone needs a blocked site.** The block page lets them ask. The request is on the **Requests** tab, for people with the permission **Staff Filter: Requests**. They can open the site for that person for an hour, four hours, the rest of the day or 7 days, in any category. It closes by itself, and **Close Now** ends it sooner. The answer appears in Chrome. Requests and who answered them are kept. **Email Alerts** tells people that a request is waiting, without saying who asked or for which site.

**Which computers**
- **Chromebooks** that your school manages are recognized.
- **Macs and PCs** need the file from **School Computers**. Without it, ClassHawk takes the computer for a personal one and doesn't filter it.
- The files belong to your school's ClassHawk extension. They only say that the computer is the school's.

**Limits**
- It works in Chrome only, not in other browsers or apps, and not in an Incognito window unless the extension is allowed there. You can turn off Incognito in Google Admin.
- If Chrome can't reach ClassHawk, sites it hasn't checked before open.
- ClassHawk tells where a computer is from the school networks under **IP Address Management**. Without any, the filter also works at school.
- While **Passive Mode** is on, nothing is blocked for staff.
- No filter catches everything. Ask your school's attorney what the law asks of you for staff computers.

**Who can change it.** The permission **Staff Filter** shows the page, and its Edit turns the filter on and changes categories and sites. **Staff Filter: Requests** is separate, because it shows which staff member asked for which site. The built-in Admin role doesn't get that one by itself.$kb$,
  ARRAY['/admin/staff-filter'], '0.100.0'
) ON CONFLICT (slug) DO NOTHING;
