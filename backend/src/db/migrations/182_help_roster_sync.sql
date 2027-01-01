-- Help for the nightly sync of Google users, groups and class rosters. As in
-- migration 107, an article changes only while it still has its shipped text.

UPDATE kb_articles SET content_version = '0.50.0', updated_at = NOW(), content = replace(content,
  $kb$**It doesn't run by itself.** Click **Sync Now** when rosters change, such as at the start of a semester or after schedule changes. Google Classroom has its own tab.$kb$,
  $kb$**It updates every night** at 1:00, once you've synced a source by hand the first time. Click **Sync Now** when you can't wait, such as at the start of a semester. Students who left a class are taken out of it too, except the ones a teacher added by hand. If a sync fails, the page says why.

Google Classroom has its own tab.$kb$)
WHERE slug = 'roster-sync' AND md5(content) = 'ca0f64d4bdbcaf90d8f6534969a07a88';

UPDATE kb_articles SET content_version = '0.50.0', updated_at = NOW(), content = replace(content,
  $kb$Chromebooks, Mosyle and Snipe-IT refresh every night at 2:30. Google **users and groups** don't. Click **Sync users/groups** when students or staff change. Someone who isn't in ClassGuard yet is also added the first time they sign in with Google.$kb$,
  $kb$Google users and groups refresh every night at 1:00, once you've clicked **Sync users/groups** the first time. Chromebooks, Mosyle and Snipe-IT follow at 2:30. Someone who isn't in ClassGuard yet is also added the first time they sign in with Google.

People who are no longer in Google Admin can't sign in to ClassGuard any more. If more than a quarter of the accounts seem to be gone, the nightly sync turns nobody off and shows a message here instead.$kb$)
WHERE slug = 'integrations' AND md5(content) = 'f6265ca59cd6a5def30cd0c90bd888ce';

UPDATE kb_articles SET content_version = '0.50.0', updated_at = NOW(), content = replace(content,
  $kb$New Google accounts are added when someone clicks **Sync users/groups** under **Integrations > Google Workspace**, or when the person first signs in.$kb$,
  $kb$New Google accounts are added every night, when someone clicks **Sync users/groups** under **Integrations > Google Workspace**, or when the person first signs in.$kb$)
WHERE slug = 'users' AND md5(content) = '08794d3bf29367096f780b96b4b02663';
