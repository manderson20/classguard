-- Help for choosing what's blocked in Import Website List, and for adding your
-- own categories (v0.39.0). Only updated while an article still has its
-- shipped text, as in migration 107.

UPDATE kb_articles SET content_version = '0.39.0', updated_at = NOW(), content =
$kb$Turns a list of websites from another filter into categories, then lets you decide what each policy blocks. Any CSV with a column of websites works, such as a blocked sites report.

**Steps**
1. **Choose a file.** It is read in your browser. Only the site names, and the counts and categories you choose, are sent to ClassGuard, so a student column never leaves your computer.
2. **Check the columns.** You see the first rows and ClassGuard's guess for the website, count and category columns, and can change each one. If the file has its own categories, you can match them to ClassGuard's.
3. **Categorize.** Sites are sorted into four groups. This step never blocks anything.
   - **Ready to import** has a category ClassGuard is confident about.
   - **Needs your check** has a weak guess or none. **Use this category** accepts the guess. **Look up sites** makes your server read each site's home page to suggest one. It visits the sites directly and doesn't use an outside lookup service.
   - **Skipped** holds sites that are probably only partly blocked, such as google.com, along with your own domain, sites on an allow list, and hosts that many unrelated sites share. Nothing is saved for them. **Skip this site** moves a site here.
   - **Already categorized** needs nothing from you.
4. **Choose what's blocked.** Tick the policies you want to set. For each one, choose **Block** or **Don't block** for a category, or open the category and choose for a single site. A site can be blocked for students and stay open for staff.
5. **Confirm.** See what each policy will block, then import. Nothing is saved or blocked before that.

Click a site's name to open it in a new tab. Tick several sites to change them together. If there's no category that fits, use **Add a category**.

**How blocking works**
- **Block** on a category blocks every site in it, including ones added later.
- **Don't block** opens only the sites in this list, never the whole category.
- The **DNS Network Policy** covers every device on the school network, staff included. If it blocks a site, no other policy can open that site at school. To block something for students only, set it in the students' policy.
- A policy for students or staff works in Chrome, at school and away. There it blocks single sites and the sites categorized by hand or by import on this server. Other sites in a blocked category are blocked on the school network, by the DNS Network Policy.
- A site a policy already allows stays open unless you choose **Block** for that site.

**Your place is kept.** An unfinished import is saved in this browser for 14 days, so you can close the page and come back. **Start over** clears it.

**Undo.** **Past imports** lists each import. **Undo** puts back its categories and its policy rules, except any that someone changed since.

**Permission:** "Import website lists" under Roles & Permissions. View shows past imports, Edit imports, and Delete undoes one. Choosing what's blocked, and undoing an import that did, also needs "Policies" (Edit). Adding a category needs "Categories" (Edit).$kb$
WHERE slug = 'import-websites' AND md5(content) = 'da585581fec3b81ce2813484dd4b3f8b';

UPDATE kb_articles SET content_version = '0.39.0', updated_at = NOW(), content = content || $kb$

**Add a category** creates one of your own, such as "Fundraising". It belongs to this server and isn't blocked until a policy blocks it. Open it to delete it, once no sites or policies use it.$kb$
WHERE slug = 'categories' AND md5(content) = '87f0db309ba7f38fc0fe85197703f34e';
