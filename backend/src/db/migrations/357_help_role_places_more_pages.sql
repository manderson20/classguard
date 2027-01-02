-- More pages work for a role limited to some schools or Google OUs (v0.80.2): Classes, Live
-- Class, Dashboard, Reports, Chat Audit and App Use. Only replaces text that ClassGuard
-- shipped, and adds sections, so what a school edited itself stays.
UPDATE kb_articles SET content_version = '0.80.2', updated_at = NOW(), content = replace(content,
  'They have a pin on this page: **Penalty Box**, **Unblock Requests**, **Screenshots**, **Filter Bypass Alerts**, **AI Chats**, **Browser History**, **Screen Time**, **Users** and a student''s page. A limited role doesn''t open any other administrator page.',
  'They have a pin on this page: **Dashboard**, **Classes** and the live class, **Penalty Box**, **Unblock Requests**, **Screenshots**, **Filter Bypass Alerts**, **AI Chats**, **Chat Audit**, **Browser History**, **Screen Time**, **App Use**, **Reports**, **Users** and a student''s page. A limited role doesn''t open any other administrator page, such as policies, network and settings.')
WHERE slug = 'roles-permissions';

DO $$
DECLARE c TEXT[];
BEGIN
  FOREACH c SLICE 1 IN ARRAY ARRAY[
    ARRAY['roles-permissions', '**Classes and a Limited Role.**', $kb$**Classes and a Limited Role.** With **All Classes**, a limited administrator sees the classes of their schools. With **Classroom Tools for Any Class** as well, their **Classroom** permissions work in those classes: start and end a class, lock screens, chat and the rest. Good to know:

- A class belongs to its school, with everyone in it. So a student of another school who takes a class there can be seen and helped in that class, and nowhere else. That includes their screen, but not saved screenshots, and not the lockdown tests that another school gave them.
- For a role limited to Google OUs, a class counts when all of its students are in those OUs.
- If one role gives the permission to see or act in classes and another gives the Classroom permission, a class has to be in the places of both.
- Creating, renaming and deleting classes, and changing who is in them, needs a role that covers the whole district.$kb$],
    ARRAY['my-classes', '**Administrators of one school**', $kb$**Administrators of one school** see the classes of their school on this page when their role is limited to it. See **Roles & Permissions**.$kb$],
    ARRAY['dashboard', '**Administrators of one school**', $kb$**Administrators of one school** see numbers for the people of their school when their role is limited to it. Lookups from devices where nobody was signed in aren't counted, because nobody knows whose they are.$kb$],
    ARRAY['reports', '**Administrators of one school**', $kb$**Administrators of one school** can make the **DNS Filtering Report** about the people of their school, and the **ClassPulse Session Summary** for its classes. The first page names the school. They only find the reports they made themselves. Reports about the whole district, such as the monthly filtering report, need a role that covers it.$kb$],
    ARRAY['chat-audit', '**Administrators of one school**', $kb$**Administrators of one school** read the conversations in which every student belongs to their school, when their role is limited to it. Conversations with a student of another school as well go to people whose role covers the whole district.$kb$],
    ARRAY['mac-app-use', '**Administrators of one school**', $kb$**Administrators of one school** see the computers of people in their school when their role is limited to it. Computers that aren't assigned to anyone aren't shown.$kb$]
  ] LOOP
    UPDATE kb_articles SET content = rtrim(content, E'\n') || E'\n\n' || c[3], content_version = '0.80.2', updated_at = NOW()
    WHERE slug = c[1] AND position(c[2] IN content) = 0;
  END LOOP;
END $$;
