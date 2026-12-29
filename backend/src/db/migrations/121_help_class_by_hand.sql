-- Help articles for making a class by hand (v0.31.0). As in migration 107,
-- only updated while they still have their shipped text, so a school's edits
-- are kept.

UPDATE kb_articles SET content_version = '0.31.0', updated_at = NOW(), content = replace(content,
  $kb$Rosters are normally filled by **Roster Sync**, not built by hand. If you see **No classes assigned yet**, ask your administrator.$kb$,
  $kb$Rosters are normally filled by **Roster Sync**. If you see **No classes assigned yet**, ask your administrator.

**Making a class by hand.** Useful for testing, or for a group that isn't in your roster source. It needs the **All classes** permission with Edit. Click **+ New class**, name it and pick the teacher. Then click **+ Add students** on the class's page and paste their email addresses, or rows from a spreadsheet that contain them. ClassGuard lists any address it couldn't add. Students must already be in ClassGuard, so run the Google sync first for new accounts. **Remove** takes a student out of the class without deleting the account. A student who is still in the class in Google Classroom or your SIS comes back at the next roster sync.$kb$)
WHERE slug = 'my-classes' AND md5(content) = 'f6d33941a958660ae2e8cd18b439e6ff';

UPDATE kb_articles SET content_version = '0.31.0', updated_at = NOW(), content = replace(content,
  $kb$instead of building class lists by hand.$kb$,
  $kb$instead of building class lists by hand. To make a single class yourself, use **+ New class** on **My Classes**.$kb$)
WHERE slug = 'roster-sync' AND md5(content) = '5f8f932b63777186348c83bd211e3ce5';
