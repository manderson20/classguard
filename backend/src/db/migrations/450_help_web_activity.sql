-- Help for the Web Activity page.
INSERT INTO kb_articles (slug, title, category, content, page_paths, content_version) VALUES (
  'web-activity', 'Web Activity', 'Policies & Safety',
  $kb$The sites, searches and videos that most students used in Chrome, for one school or for all of them. It never shows names.

1. Open **Policies & Safety > Web Activity** and choose **Sites**, **Searches** or **Videos**.
2. Choose a school and a time. **Choose Dates** takes up to a year.
3. **Most Students** puts first what the most different students used. The other button puts first what was opened most often, which one student who keeps reloading can push up.
4. **PDF** has the top 25 of all three lists, to print or share. **Spreadsheet** has every line that the page can show.

**Small groups.** A site, search or video is only listed when at least 5 different students used it in the time and school you chose. Otherwise a line could point to one student. The page says how many are left out, but not what they are. If fewer than 5 students used Chrome, it shows nothing at all, not even totals. The files follow the same rule. To look into one student, use **Browser History**, which has its own permission.

**What is counted**
- Pages that students opened, or tried to open, in Chrome with the ClassHawk extension, at school and at home. Other browsers and apps aren't included, and neither are staff.
- **Blocked** is how many of those were blocked.
- **Searches** are from Google, Bing, YouTube and other known search pages. Capital letters make no difference.
- **Videos** are YouTube and Vimeo videos opened on their own page. A video inside another website, or one that YouTube starts by itself after another, isn't always counted.
- A page that is loaded again counts again.
- The list goes back as far as ClassHawk keeps browsing history. The page says so when your dates start earlier.
- Numbers can be up to ten minutes old. The first time you choose a long period, counting can take a while.

**Who can see it.** The permission **Web Activity**. In a role limited to some schools or Google OUs, the page only counts those students.$kb$,
  ARRAY['/admin/web-activity'], '0.98.0'
) ON CONFLICT (slug) DO NOTHING;

UPDATE kb_articles SET updated_at = NOW(), content_version = '0.98.0',
  content = replace(content, '**Browser History**, **Screen Time**, **App Use**, **Reports**', '**Browser History**, **Web Activity**, **Screen Time**, **App Use**, **Reports**')
WHERE content LIKE '%**Browser History**, **Screen Time**, **App Use**, **Reports**%';
UPDATE kb_articles SET updated_at = NOW(), content_version = '0.98.0',
  content = rtrim(content, E'\n') || E'\n\nFor the sites, searches and videos that most students used, by school, see **Policies & Safety > Web Activity**.'
WHERE slug = 'reports' AND content NOT LIKE '%Web Activity%';
