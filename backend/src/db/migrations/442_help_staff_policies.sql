-- Help for policies that apply to staff.
INSERT INTO kb_articles (slug, title, category, content, page_paths, content_version) VALUES (
  'staff-policies', 'Policies for Staff', 'Policies & Safety',
  $kb$A policy applies to students or to staff. One for staff filters Chrome on the school's computers, such as when a staff member takes one home. Without a policy for staff, nothing is filtered for them in Chrome.

**Set it up**
1. In Google Admin, install the ClassHawk extension for the organizational units your staff are in, the same way as for students.
2. Under **Integrations > Google Workspace > Chrome Extension > Staff Computers**, download the file for Macs or Windows PCs and send it to the school's staff computers. Chromebooks need nothing.
3. Under **Policies**, click **New Policy**, give it a name and choose **Staff** under **Applies To**.
4. Choose what it blocks, on the same tabs as for students.
5. Tell your staff.
6. Under **Applied To**, assign it to the OU your staff are in. **Off-Campus Only** leaves the school network to do the filtering at school.

Chrome follows within about a minute.

**Who counts as staff.** Every account in that OU that isn't a student, administrators included. A policy for students never reaches them, even from an OU above, and a policy for staff never reaches students.

**What staff get from the District policy**
- With **Policy Inheritance** on, staff with a policy also get what the District policy blocks, and their own policy can't open it. Put blocks meant only for students in a policy for students. **Policy Map** shows where each block comes from: choose the OU, then **Staff**.
- With it off, only the closest policy for staff counts.
- Categories marked as always blocked count for staff too. With inheritance off, a policy can allow one. With it on, only the District policy can.

**What staff never get.** No lock screens, Penalty Box, lessons, lockdown tests or Live View. ClassHawk doesn't save what they open in Chrome: blocked pages are only counted per day, without names or sites. Website lookups on the school network are still logged for every device, and AI chats of staff follow their own switch.

**When someone needs a blocked site.** The block page lets them ask. The request is under **Unblock Requests > Staff**, for people with the permission **Staff Unblock Requests**. They can open the site for that person for an hour, four hours, the rest of the day or 7 days, in any category. It closes by itself, and **Close Now** ends it sooner. The answer appears in Chrome. Requests and who answered them are kept. **Email Alerts** there tells people that a request is waiting, without saying who asked or for which site.

**Which computers**
- **Chromebooks** that your school manages are recognized.
- **Macs and PCs** need the file from **Staff Computers**. Without it, ClassHawk takes the computer for a personal one and doesn't filter it.
- The files belong to your school's ClassHawk extension. They only say that the computer is the school's.

**Limits**
- It works in Chrome only, not in other browsers or apps, and not in an Incognito window unless the extension is allowed there. You can turn off Incognito in Google Admin.
- If Chrome can't reach ClassHawk, sites it hasn't checked before open.
- ClassHawk tells where a computer is from the school networks under **IP Address Management**. Without any, every computer counts as off campus.
- A policy for staff can only apply to OUs, not to groups, single people or networks. **Limit Google Accounts** is only for students.
- While **Passive Mode** is on, nothing is blocked for staff.
- No filter catches everything. Ask your school's attorney what the law asks of you for staff computers.

**Who can change it.** The permission **Policies** covers policies for staff too. **Staff Unblock Requests** is separate, because it shows which staff member asked for which site. The built-in Admin role doesn't get that one by itself.$kb$,
  ARRAY['/admin/unblock-requests'], '0.100.0'
) ON CONFLICT (slug) DO NOTHING;
