-- Help articles for a school's own account types (v0.35.0). As in migration
-- 107, only updated while they still have their shipped text, so a school's
-- edits are kept.

UPDATE kb_articles SET content_version = '0.35.0', updated_at = NOW(), content = replace(content,
  $kb$students, teachers, admins, and superadmins.$kb$,
  $kb$students, staff, teachers, admins, and superadmins.$kb$) || $kb$

**Account types.** Student, Staff, Teacher, Admin and Super Admin are built in. Use **Staff** for people who work at the school but don't teach. To name other groups, such as paraprofessionals or substitutes, click **Account types**, then **+ Add type**. Choose whether to treat these people as staff, teachers or students:

- **Staff:** gets only what their extra roles give.
- **Teacher:** gets the **Teacher** role.
- **Student:** handled like every other student.

That choice can't be changed later. To treat people differently, add another type and move them to it. If you delete a type, its people go back to the built-in type it was based on.

A super admin gives someone a type with **Edit** in the **Roles** column. To do it for a whole Google OU, use **Role Mapping by OU** under **Integrations > Google Workspace**. Adding, renaming and deleting types needs the **Account types** permission.$kb$
WHERE slug = 'users' AND md5(content) = 'aed0a9b11108d34b39627492576e3f6a';

UPDATE kb_articles SET content_version = '0.35.0', updated_at = NOW(), content = replace(content,
  $kb$choose the **Staff** account type.$kb$,
  $kb$choose the **Staff** account type, or one of your own types that is treated as staff. You add those on **Users**, under **Account types**. An account type of your own is only a name: it gives no permissions beyond the built-in type it is based on.$kb$)
WHERE slug = 'roles-permissions' AND md5(content) = 'a4f074c0ce58cf38c73adabcfbd98c32';
