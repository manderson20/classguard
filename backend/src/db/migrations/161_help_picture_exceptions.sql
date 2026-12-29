-- Help for unblurred pictures (v0.41.0). The two updates only replace text that ClassGuard shipped.
INSERT INTO kb_articles (slug, title, category, content, page_paths, content_version) VALUES (
  'unblurred-pictures', 'Unblurred Pictures', 'Policies & Safety',
  $kb$Lets chosen students see pictures ClassGuard would blur, such as anatomy photos for a medical class. Everyone else still gets the blurring. See **Site Review** for how pictures are checked.

**Adding one**
- Choose a class, a group or a single student.
- Choose one site, which includes its subdomains, or every site. With every site they have no blurring at all, so prefer single sites.
- Look at the site first. ClassGuard won't check any picture there for them. Take extra care with a search engine, because that covers every picture in its results.

Student devices pick up a change within about two minutes. **Blur again** removes it. If it was for a class, it stops when the class ends.

**What doesn't change**
- Blocked sites stay blocked for them, including sites in Adult Content. This only stops the blurring.
- When ClassGuard takes a screenshot, it still covers the pictures on these sites.
- A site isn't added to Site Review because of pictures these students saw there.

**Asking for a site**
- **Students** see a note in the corner of a page where a picture was blurred. They choose **I need it for class** and write why.
- **Teachers** open their class, choose **Blurred pictures**, and enter the site and what it's for. The same window shows what is already allowed and what is still waiting.

Requests go to **Unblock Requests**. The setting for who can send unblock requests applies here too: if it is staff only, students don't see the note.

**Permission:** "Unblurred Pictures" under Roles & Permissions. View shows the list, Edit adds to it and is needed to approve a request, and Delete removes from it. Teachers don't have it unless you give it to them.$kb$,
  ARRAY['/admin/unblurred-pictures'], '0.41.0'
) ON CONFLICT (slug) DO NOTHING;

UPDATE kb_articles SET content_version = '0.41.0', updated_at = NOW(), content =
  $kb$Checks websites that aren't in any category yet, and blurs pornographic pictures on any website. When a student opens one, ClassGuard blocks it if the evidence is strong. If there are warning signs but not enough to be sure, it takes a screenshot of the student's browser and adds the site here for you to decide.

**What it looks at**
- Words in the site's address.
- The site's own home page, which your server reads directly. No outside lookup service or AI is used.
- The page the student opened. The extension looks for listed words on the device and sends only the words it found, the page title and the names of linked sites, never the page's text.
- Whether the page links to several known bad sites, or labels itself as adult.

It only looks for categories the student's own policy blocks, so changing a policy changes what it looks for. Flagged words you add under **Safety Alerts** count too.

**What is never blocked automatically**
- Your own domain, sites on an allow list, and services schools rely on aren't checked at all.
- School and government sites, and sites about self-harm, always go to you instead. So do sites that look like news, help or learning.
- A site is never blocked only because of what one student's device reported, unless the page labels itself as adult.
- On hosts many people share, such as github.io, only the one site is blocked, not the whole host.

**Blurred pictures**
- The Chrome extension checks larger pictures, including video covers, as they come on screen. Ones that look like pornography are blurred. This applies to students whose policy blocks **Adult Content**.
- Any site with a blurred picture is added to **Needs review**, even if it already has a category or you allowed it earlier for another reason. It isn't blocked until you decide. The list shows how many pictures were blurred, the strongest match and the first page.
- Search engines and services schools rely on, such as Google, aren't listed, because blocking them would affect everyone. Their pictures are still blurred. Your own domain isn't checked.
- Pictures are checked on the student's device. They aren't sent to your server or to any outside service. When ClassGuard takes a screenshot, it covers the larger pictures on the page that haven't been checked yet.
- It makes mistakes both ways. A picture can show for a moment before it is blurred, some pornography will be missed, and some ordinary pictures of people will be blurred. Playing video, animations after their first frame, and very small pictures aren't checked. Keep SafeSearch and category blocking on.
- If ordinary pictures are blurred on a site, choose **Allow and stop blurring**. That applies to everyone. To show a site's pictures to one class or group only, such as anatomy for a medical class, use **Unblurred Pictures**.

**Reviewing sites**
- **Needs review:** pick a category and choose **Block**, or choose **Allow**. Students can still open these sites until you decide. The menu shows how many are waiting.
- **Blocked:** each site shows why it was blocked. **Allow** undoes it.
- **Allowed:** ClassGuard doesn't check the site again, but still checks its pictures unless you stopped that.

Student devices pick up a decision within about two minutes. Blocking gives the site a category, so on your network it is also blocked for anyone else whose filtering blocks that category, including staff.

**How strict.** **Careful** blocks only near-certain sites, **Balanced** blocks clear cases, and **Strict** blocks on less evidence and makes more mistakes. You can also turn the check off. Blurring pictures has its own switch and its own setting. Unknown sites then load, with a screenshot each time, as they did before version 0.36.0.

**Permission:** "Site Review" under Roles & Permissions. View shows the list, and Edit makes decisions and changes the settings. Seeing the student's name, the page and the screenshot also needs "Screenshots".$kb$
WHERE slug = 'site-review' AND md5(content) = '256d5078d2fd3d1b542dca1c5c8d57b1';

UPDATE kb_articles SET content_version = '0.41.0', updated_at = NOW(), content =
  $kb$Students and staff can request access to a blocked site directly from the block page. This is the admin queue for approving or denying those requests.

Approving a request here typically means adding an exception to the relevant policy or category — it isn't just a ticket-tracking dismissal.

**Blurred pictures.** Requests marked **Blurred pictures** ask for the pictures on a site to be shown, for example for an anatomy lesson. Students send them from the note that appears where a picture was blurred. Teachers send them for a class, from **Blurred pictures** on the class page. When you approve one, you choose who sees the pictures: the student, the whole class, or another class or group. Approving also needs the "Unblurred Pictures" permission (Edit). See **Unblurred Pictures**.$kb$
WHERE slug = 'unblock-requests' AND md5(content) = '588298ab2c9250e6e1485ea81c96d195';
