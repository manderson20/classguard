-- Help for Import Website List (v0.32.0). As in migration 107, the existing
-- article is only updated while it still has its shipped text.

INSERT INTO kb_articles (slug, title, category, content, page_paths, content_version) VALUES (
  'import-websites', 'Import Website List', 'Policies & Safety',
  $kb$Turns a list of websites from another filter into categories your policies can use. Any CSV with a column of websites works, such as a blocked sites report.

**Steps**
1. **Choose a file.** It is read in your browser. Only the site names, and the counts and categories you choose, are sent to ClassGuard, so a student column never leaves your computer.
2. **Check the columns.** ClassGuard finds the website and count columns. If the file has its own categories, you can match them to ClassGuard's.
3. **Review the sites.** They are sorted into four groups:
   - **Ready to import** has a category ClassGuard is confident about.
   - **Needs your check** has a weak guess or none. **Look up sites** makes your server read each site's home page to suggest a category. It visits the sites directly and doesn't use an outside lookup service.
   - **Left out** holds sites that are probably only partly blocked, such as google.com, along with your own domain, sites on an allow list, and hosts that many unrelated sites share.
   - **Already categorized** needs nothing from you.
4. **Import.** The last step shows, for each category, which policies block it.

**What importing does.** It saves the categories on this server as set by hand. They take priority over the downloaded lists and stay when those lists sync. Importing doesn't change any policy. A site is blocked only if a policy blocks its category, or if the category is blocked by default.

You can stop partway and import the same file again later. Sites you already did show under **Already categorized**. **Past imports** lists each import with an **Undo** that puts its sites back to how they were.

**Permission:** "Import website lists" under Roles & Permissions. View shows past imports, Edit imports, and Delete undoes one.$kb$,
  ARRAY['/admin/import-websites'], '0.32.0'
) ON CONFLICT (slug) DO NOTHING;

UPDATE kb_articles SET content_version = '0.32.0', updated_at = NOW(), content = content || $kb$

To categorize many sites at once from a CSV file, use **Import website list**. Categories set by hand or imported belong to this server, take priority over the downloaded lists, and are included in configuration backups.$kb$
WHERE slug = 'categories' AND md5(content) = '1edcf328fe4be5389ebe872393085435';
