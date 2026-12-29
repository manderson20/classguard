-- Help for Site Review (v0.37.0).
INSERT INTO kb_articles (slug, title, category, content, page_paths, content_version) VALUES (
  'site-review', 'Site Review', 'Policies & Safety',
  $kb$Checks websites that aren't in any category yet. When a student opens one, ClassGuard blocks it if the evidence is strong. If there are warning signs but not enough to be sure, it takes a screenshot of the student's browser and adds the site here for you to decide.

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

**Reviewing sites**
- **Needs review:** pick a category and choose **Block**, or choose **Allow**. Students can still open these sites until you decide. The menu shows how many are waiting.
- **Blocked:** each site shows why it was blocked. **Allow** undoes it.
- **Allowed:** ClassGuard doesn't check these again.

Student devices pick up a decision within about two minutes. Blocking gives the site a category, so on your network it is also blocked for anyone else whose filtering blocks that category, including staff.

**How strict.** **Careful** blocks only near-certain sites, **Balanced** blocks clear cases, and **Strict** blocks on less evidence and makes more mistakes. You can also turn the check off. Unknown sites then load, with a screenshot each time, as they did before version 0.37.0.

**Permission:** "Site Review" under Roles & Permissions. View shows the list, and Edit makes decisions and changes the settings. Seeing the student's name and the screenshot also needs "Screenshots".$kb$,
  ARRAY['/admin/site-review'], '0.37.0'
) ON CONFLICT (slug) DO NOTHING;
