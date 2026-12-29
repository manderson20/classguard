-- Help articles for several roles per person and view/edit/delete permissions
-- (v0.25.0). As in migration 107, only updated while they still have their
-- seeded text, so a school's edits are kept.

UPDATE kb_articles SET content_version = '0.25.0', updated_at = NOW(), content =
  $kb$A role is a group of permissions. Give people roles to decide which pages they can open and what they can do there.

**Several roles add together.** A person can have more than one role and gets everything any of them allows. One role never takes away what another gives.

**Actions.** Most areas have up to three:

- **View:** open the page and see its data.
- **Edit:** add, change, run or sync things.
- **Delete:** remove things for good.

Ticking **Edit** or **Delete** also ticks **View**. Areas marked **Sensitive** show private student data or can affect the whole system, so give them out carefully.

**Built-in roles.** **Super Admin** always has everything and can't be changed. **Admin** and **Teacher** go to everyone with that account type, and you can change what they allow. A teacher's **Classroom** permissions only reach their own classes and students, unless one of their roles also has **All classes** or **Classroom tools for any class**.

**Extra roles.** Click **New Role**, give it a name, and start from nothing or from a copy of another role. Tick the permissions and click **Save Permissions**. Then open **Users**, click **Edit** beside someone's roles, and tick the ones they need. For someone who should have only extra roles, choose the **Staff** account type.

Changes apply right away. People see their new menu when they come back to the ClassGuard tab or reload the page.

**After an update,** permissions for new features are added to **Admin**, and to **Teacher** for classroom features. Sensitive ones aren't added to **Admin**, so tick those yourself. Extra roles never change by themselves.

Only super admins can open this page, assign roles, create accounts and set passwords. A few server tasks are also theirs alone, such as restoring a backup and changing the HA cluster.$kb$
WHERE slug = 'roles-permissions' AND md5(content) = '3c21cdcd24bedb822701d2de2a7138e5';

UPDATE kb_articles SET content_version = '0.25.0', updated_at = NOW(), content = replace(content,
  $kb$Role changes and granular admin permissions are managed from **Roles & Permissions**, not from this page.$kb$,
  $kb$The **Roles** column shows each person's account type and extra roles. Super admins can click **Edit** there to change them. A person can have several roles, and what they allow adds together. What each role allows is set in **Roles & Permissions**.$kb$)
WHERE slug = 'users' AND md5(content) = '6873ca30c39fe8ca8464451d361a87a6';
