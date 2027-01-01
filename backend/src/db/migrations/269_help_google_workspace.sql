-- Google Workspace has a page for each job. The setup steps are an article, and
-- the other articles use the new names. An edited sentence stays as it is.
INSERT INTO kb_articles (slug, title, category, content, page_paths, content_version) VALUES (
  'google-workspace-setup', 'Google Workspace Setup', 'System',
  $kb$Connect ClassGuard to Google Workspace, so it knows your users, groups, organizational units and Chromebooks. You need a super admin account in Google and the **Integrations** and **Settings** permissions in ClassGuard. The pages are under **System > Integrations > Google Workspace**.

## 1. Make a service account in Google Cloud

ClassGuard reads Google with a service account, an account for a program instead of a person. It is separate from the clients for **Google Sign-In** and the **Chrome Extension**.

1. Open the [Google Cloud Console](https://console.cloud.google.com/iam-admin/serviceaccounts) and choose your project, or make one.
2. Under **IAM & Admin > Service Accounts**, click **Create Service Account**, give it a name and finish.
3. Open the new account. On the **Details** page, copy its **Unique ID**, which is a long number. Google also calls it the client ID.
4. On the **Keys** page, click **Add Key > Create new key**, choose **JSON** and click **Create**. A file downloads. Keep it private: it gives access to your Google data.
5. Under **APIs & Services > Library**, enable these:
   - **Admin SDK API**: users, groups, organizational units and Chromebooks
   - **Google Slides API** and **Google Drive API**: lets teachers import their own Google Slides into a ClassPulse lesson
   - **Chrome Policy API**: reads the bookmarks you manage in Google Admin

## 2. Give it permission in Google Admin

1. In ClassGuard, open **Service Account** and click **Copy All** under **Google Permissions**.
2. In [Google Admin](https://admin.google.com), open **Security > Access and data control > API controls** and click **Manage Domain Wide Delegation**.
3. Click **Add new**. Paste the Unique ID from step 1 as the client ID, and the permissions as the OAuth scopes. Click **Authorize**.

When an update of ClassGuard needs another permission, edit this entry and paste the whole list again.

**Turning off lost Chromebooks.** The list only lets ClassGuard read. To disable a Chromebook from **Lost Mode**, also add `https://www.googleapis.com/auth/admin.directory.device.chromeos`.

## 3. Enter it in ClassGuard

On the **Service Account** page:

- **Service Account Key:** open the file from Google in a text editor and paste all of it.
- **Super Admin Email:** the address of a super admin in Google. Google only answers the service account on behalf of a person.
- **Customer ID:** leave it blank, unless your Google partner told you to use another one.

Click **Save**.

## 4. Choose account types

On the **Account Type Rules** page, choose which account type people in each organizational unit get. Only super admins see it. Do this before the first sync, because everyone without a rule becomes a student.

- A rule also covers the units below it. If more than one fits, the longest one counts: `/Employees/Teachers` wins over `/Employees`.
- **Lock Screens** decides whether ClassGuard may lock or restrict students in that unit: screen locks, Penalty Box, lockdown tests and the Mac setup screen. It works as soon as you save. Accounts that aren't students are never locked.
- Every sync applies the rules, also to people who are already in ClassGuard. **Apply to Existing Users** does it right away, without a sync. Someone whose account type was set by hand on the **Users** page keeps it.
- Your own account types are made on the **Users** page.

## 5. Sync

On the **Sync** page, click **Sync Users**. When it's done, click **Sync Chromebooks**. In a large district this takes a few minutes.

After that, users, groups and organizational units sync every night at 1:00, and Chromebooks at 2:30. **View Chromebooks** opens the list under **All Devices**.

## Accounts that are missing from Google

People who are no longer in Google are turned off and can't sign in to ClassGuard. If more than 20 accounts and 5% of the school are missing at once, ClassGuard turns nobody off and shows which organizational units they were in.

- **They left,** for example after a school year or months without a sync: click **Turn Off ... Accounts** and confirm. You can turn an account on again on the **Users** page.
- **They are still at your school:** don't turn them off. Check **Super Admin Email** and **Customer ID** on the **Service Account** page, then sync again.

**Classes from Google Classroom** need two more permissions, which the **Roster Sync** page lists.

## If the sync shows a problem

- **Not authorized, or a scope is missing:** compare the client ID and the permissions in Google Admin with step 2. A change there can take a few minutes, and up to 24 hours.
- **An API has not been used or is disabled:** enable it in the project of the service account, as in step 1.
- **The key isn't valid:** paste the whole file again, including the first `{` and the last `}`.$kb$,
  ARRAY['/admin/integrations/google'], '0.68.8'
) ON CONFLICT (slug) DO NOTHING;

CREATE FUNCTION pg_temp.reword(article TEXT, old TEXT, new TEXT) RETURNS VOID LANGUAGE sql AS $$
  UPDATE kb_articles SET content = replace(content, old, new), content_version = '0.68.8', updated_at = NOW()
  WHERE slug = article AND position(old IN content) > 0;
$$;

SELECT pg_temp.reword('integrations', '**Rules by OU** decides which account type people in each organizational unit get, and whether their screens may be locked.',
  '**Account Type Rules** decides which account type people in each organizational unit get, and whether their screens may be locked. See **Google Workspace Setup** for the steps.');
SELECT pg_temp.reword('integrations', '**Sync users/groups**', '**Sync Users**');
SELECT pg_temp.reword('integrations', '**Turn off ... accounts**', '**Turn Off ... Accounts**');
SELECT pg_temp.reword('users', '**Sync users/groups** under **Integrations > Google Workspace**', '**Sync Users** under **Integrations > Google Workspace > Sync**');
SELECT pg_temp.reword('users', 'To do it for a whole Google OU, use **Rules by OU** under **Integrations > Google Workspace**.',
  'To do it for a whole organizational unit in Google, use **Account Type Rules** under **Integrations > Google Workspace**.');
SELECT pg_temp.reword(slug, '**Integrations > Google Workspace > Rules by OU**', '**Integrations > Google Workspace > Account Type Rules**') FROM kb_articles;
