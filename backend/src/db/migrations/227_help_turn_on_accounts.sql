-- Turning an account back on (v0.56.8). Only where the article still has the
-- sentence ClassGuard shipped.
UPDATE kb_articles SET content_version = '0.56.8', updated_at = NOW(), content = replace(content,
  '**Account types.** Student, Staff, Teacher, Admin and Super Admin are built in.',
  '**Accounts that are off.** Someone whose account is off can''t sign in to ClassGuard. The list shows **Off** under their name, with the reason. To see only those, choose **Off** in the **On and off** menu. Click **Turn on** to let the person sign in again.

- **Not in Google:** the person wasn''t in Google Admin at the last sync. If they still aren''t at the next one, which runs every night, the account is turned off again. To keep it on, restore the person in Google Admin. Then the sync also turns the account on by itself.
- **Turned off by an older Google sync:** the account was made in ClassGuard, and versions before 0.56.6 turned it off by mistake. It stays on once you turn it on.

Super admins can turn on any account. Others need the **Turn accounts back on** permission, and can''t turn on an account that is allowed to do more than their own.

**Account types.** Student, Staff, Teacher, Admin and Super Admin are built in.')
WHERE slug = 'users'
  AND strpos(content, '**Account types.** Student, Staff, Teacher, Admin and Super Admin are built in.') > 0
  AND strpos(content, '**Accounts that are off.**') = 0;

UPDATE kb_articles SET content_version = '0.56.8', updated_at = NOW(), content = replace(content,
  'If they really left, click **Turn off ... accounts** under the message and confirm.',
  'If they really left, click **Turn off ... accounts** under the message and confirm. You can turn an account on again on the **Users** page.')
WHERE slug = 'integrations'
  AND strpos(content, 'You can turn an account on again on the **Users** page.') = 0;
