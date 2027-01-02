-- Help: what Chrome sends is only kept of students. Adds one line, so what a school
-- edited itself stays.
UPDATE kb_articles SET content_version = '0.99.1', updated_at = NOW(), content = replace(content,
  $kb$- What people type into AI websites is under **AI Chats**, if your school records it.$kb$,
  $kb$- Only students are recorded here. Pages that staff open are not saved, even if the extension is installed for them.
- What people type into AI websites is under **AI Chats**, if your school records it.$kb$)
WHERE slug = 'browser-history' AND strpos(content, 'Only students are recorded here') = 0;
