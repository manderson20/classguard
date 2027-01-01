-- Limiting a role to some schools or Google OUs (v0.80.0). Adds a section, so what a
-- school edited itself stays.
DO $$
DECLARE c TEXT[];
BEGIN
  FOREACH c SLICE 1 IN ARRAY ARRAY[
    ARRAY['roles-permissions', '**Limiting a Role to Some Schools.**', $kb$**Limiting a Role to Some Schools.** A building administrator can have the **Admin** role for only their own school. Only super admins set this.

1. Open **Users**. In the person's **⋯** menu, choose **Edit Roles**.
2. Beside **Covers**, click **Change**. The Admin role has its own **Covers**, and so does each extra role you tick.
3. Choose **Only These Places**, and tick schools, Google organizational units (OUs), or both. OUs below a chosen one are included.
4. Click **Use Places**, then **Save Roles**.

The person then only sees and changes people in those places, on pages, in searches, in downloads and in notices. Good to know:

- **Schools come from Roster Sync.** A school covers the students and staff who belong to it. When someone moves to another school, they follow after the next sync, with their history.
- **Roles still add together.** If two roles allow the same thing in different places, the person has both places.
- **Only some pages can be limited.** They have a pin on this page: **Penalty Box**, **Unblock Requests**, **Screenshots**, **Filter Bypass Alerts**, **AI Chats**, **Browser History**, **Screen Time**, **Users** and a student's page. A limited role doesn't open any other administrator page. To give someone one of those as well, add another role that covers the whole district.
- **Classes someone teaches** always stay theirs, whatever their roles cover.
- **Opening a blocked site:** a limited administrator can open it for a class or a student of their schools. Groups, policies and the whole district need a role without a limit.
- **Students without a school or OU, and requests from people who weren't signed in,** go to people whose role covers the whole district.
- **If a school or OU is deleted or renamed,** the role covers fewer people, never more. Super admins see a yellow line at the top of ClassGuard until they change the person's roles.$kb$],
    ARRAY['users', '**What a Role Covers.**', $kb$**What a Role Covers.** Super admins see a **Covers** column: the whole district, or the schools and Google OUs a person's roles are limited to. Change it with **Edit Roles** in the **⋯** menu. **Roles & Permissions** explains how a limited role works.$kb$],
    ARRAY['penalty-box', '**Administrators of one school**', $kb$**Administrators of one school** only see and answer requests for their own students when their role is limited to that school. See **Roles & Permissions**.$kb$],
    ARRAY['unblock-requests', '**Administrators of one school**', $kb$**Administrators of one school** only see requests from their own students and classes when their role is limited to that school, and can open a site for a class or a student there. See **Roles & Permissions**.$kb$]
  ] LOOP
    UPDATE kb_articles SET content = rtrim(content, E'\n') || E'\n\n' || c[3], content_version = '0.80.0', updated_at = NOW()
    WHERE slug = c[1] AND position(c[2] IN content) = 0;
  END LOOP;
END $$;
