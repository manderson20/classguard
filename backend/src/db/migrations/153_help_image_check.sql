-- Help for blurred pictures (v0.40.0). Only replaces the text from migration 141.
UPDATE kb_articles SET content_version = '0.40.0', updated_at = NOW(), content =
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
- If ordinary pictures are blurred on a site, choose **Allow and stop blurring**.

**Reviewing sites**
- **Needs review:** pick a category and choose **Block**, or choose **Allow**. Students can still open these sites until you decide. The menu shows how many are waiting.
- **Blocked:** each site shows why it was blocked. **Allow** undoes it.
- **Allowed:** ClassGuard doesn't check the site again, but still checks its pictures unless you stopped that.

Student devices pick up a decision within about two minutes. Blocking gives the site a category, so on your network it is also blocked for anyone else whose filtering blocks that category, including staff.

**How strict.** **Careful** blocks only near-certain sites, **Balanced** blocks clear cases, and **Strict** blocks on less evidence and makes more mistakes. You can also turn the check off. Blurring pictures has its own switch and its own setting. Unknown sites then load, with a screenshot each time, as they did before version 0.36.0.

**Permission:** "Site Review" under Roles & Permissions. View shows the list, and Edit makes decisions and changes the settings. Seeing the student's name, the page and the screenshot also needs "Screenshots".$kb$
WHERE slug = 'site-review' AND md5(content) = 'e742a31289c12c44b461a9f03bd3f9e5';
