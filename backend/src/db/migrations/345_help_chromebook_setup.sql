-- One guide for setting up Chromebooks, from the sign-in client to undoing it. The
-- articles that described a part of it now point to it. The updates do nothing
-- where a school edited the text.
INSERT INTO kb_articles (slug, title, category, content, page_paths, content_version) VALUES (
  'chromebook-setup', 'Chromebook Setup', 'Device Fleet',
  $kb$Puts the ClassGuard extension on Chromebooks and tries it on one test student before anyone else gets it. Allow about an hour, plus the time Google takes to pass changes on. **Bold** words are what the screen shows. Google changes its pages now and then, so a name there can differ a little.

**You need**
- A Google administrator account, and a ClassGuard super admin account.
- ClassGuard at a web address with a valid certificate. Set it up under **System > High Availability**.
- Google accounts connected to ClassGuard, as described in **Google Workspace Setup**.
- One Chromebook that is managed by your school, and one test student account. Don't test with your own account, because ClassGuard filters students only.

## 1. Set Up the Sign-In Client

The extension signs students in to ClassGuard with their Google account. Google needs a client for that. You do this once. If the box **OAuth Client ID** in step 1 already says **Set up**, go on with part 2.

1. In ClassGuard, choose **Admin** in the list at the top of the menu. Open **System > Integrations > Google Workspace > Chrome Extension**.
2. In the box **OAuth Client ID**, click **Settings**. Copy the **Item ID**, and leave the window open.
3. In another tab, open `https://console.cloud.google.com/apis/credentials` and choose the project you use for ClassGuard.
4. Click **Create Credentials**, then **OAuth client ID**. If Google asks you to set up a consent screen first, do that and choose **Internal**.
5. Under **Application type**, choose **Chrome Extension**. Type a name, paste the **Item ID**, and click **Create**.
6. Copy the client ID. Paste it in ClassGuard under **Extension OAuth Client ID** and click **Save**.

If ClassGuard shows no **Item ID** yet, the server is still making the key it comes from. Wait a few minutes and load the page again. **System > High Availability** shows what it is waiting for.

## 2. Copy Four Values from ClassGuard

Open ClassGuard at the address the Chromebooks will use, by name and not by number, because the page builds the **Update URL** from it. Go to **System > Integrations > Google Workspace > Chrome Extension** and put these in a note:

1. The client ID: under **OAuth Client ID**, click **Settings**, copy **Extension OAuth Client ID** and click **Cancel**.
2. The **Extension ID**, 32 letters: click **Copy** beside it.
3. The **Update URL**, which ends in `/downloads/update.xml`: click **Copy** beside it.
4. The managed configuration, which tells the extension where your server is: click **Copy** in the dark box. It looks like this, with your own address:

```
{
  "serverUrl": { "Value": "https://classguard.example.org" }
}
```

## 3. Make a Test Organizational Unit

An organizational unit is a folder of accounts in Google Admin. Settings you change on the test unit reach only the accounts in it.

1. Go to `https://admin.google.com` and open **Directory > Organizational units**.
2. Point at the unit your students are in and click **Create new organizational unit**. Made there, the new unit keeps all the other student settings.
3. Name it `ClassGuard Test` and click **Create**.
4. Open **Directory > Users** and check the box beside the test student. Click **More > Change organizational unit**, choose the test unit, then click **Continue** and **Change**.

From here on, each time a Google page lists the units on the left, click the test unit first and check that it stays highlighted.

## 4. Allow the Sign-In

Without this, students are asked to allow the sign-in, and ClassGuard can't work for anyone who clicks **Deny**.

1. In Google Admin, open **Security > Access and data control > API controls** and click **Manage App Access**.
2. Beside **Configured apps**, click **Configure new app**.
3. Paste the client ID, click **Search**, and click the app in the results.
4. Click **Select org units**, then **Include organizations**. Check the test unit, click **Select**, then **Continue**.
5. Choose **Trusted** and click **Continue**. Check the summary and click **Finish**.

Google says this can take up to 24 hours. It is usually faster. Go on with the next part meanwhile.

## 5. Take the Test Unit Out of Your Other Filter

Skip this if your school has no other filter. Two filters on one Chromebook both block, so you can't tell which one did it. This example uses GoGuardian.

1. In Google Admin, open **Devices > Chrome > Apps & extensions > Users & browsers** and click the test unit.
2. Click the other filter's extension in the list. GoGuardian normally has two: **GoGuardian** and **GoGuardian License**.
3. On the right, under **Installation policy**, choose **Block**. Click **Save** or **Override**, whichever it shows.
4. Do the same for each extension of that filter.

Your other units keep the filter. Google turns a blocked extension off, but may still list it on the Chromebook. If the other filter also works on your network, it can still block websites at school. Use a phone's hotspot to see ClassGuard by itself.

## 6. Install ClassGuard

1. On the same page, with the test unit selected, point at the **+** at the bottom right and choose **Add Chrome app or extension by ID**.
2. Paste the **Extension ID**.
3. In the list under it, choose **From a custom URL** and paste the **Update URL**. Click **Save**.
4. Click ClassGuard in the list. It may be shown as its ID.
5. On the right, under **Installation policy**, choose **Force install**. Students can't remove it then.
6. Under **Policy for extensions**, paste the managed configuration.
7. Click **Save** or **Override**.

New versions of the extension install by themselves. You don't have to come back here after an update.

## 7. Close the Ways Around It

Open **Devices > Chrome > Settings** and choose the tab for users and browsers. With the test unit selected, find each setting with the search box. Click **Save** or **Override** after each one. Leave a setting that already has the right value.

- **Incognito mode:** choose **Disallow incognito mode**. Extensions don't run in incognito windows by default.
- **Developer tools:** choose **Never allow use of built-in developer tools**. If there is a second choice for the extensions page, choose **Do not allow use of developer tools on extensions page**.
- **Task manager:** choose **Block users from ending processes with the Chrome task manager**. Otherwise students can stop the extension there.
- **Sign-in to secondary accounts:** only if you limit students to school Google accounts (see **Policies**). Choose **Allow users to only sign in to the Google Workspace domains set below** and enter your school's domains.

Then choose the tab **Device settings**. These count for the Chromebook, whoever uses it, so select the unit the Chromebook is in:

- **Guest mode:** choose **Disable guest mode**. The extension doesn't run for guests.
- **Sign-in restriction:** choose **Restrict sign-in to a list of users**, and enter `*@` followed by your school's domain. Students then can't use a personal account on it.

The device settings reach every Chromebook in that unit, not only the test one.

## 8. Make a Test Policy

1. In ClassGuard, open **System > Integrations > Google Workspace > Sync** and click **Sync Users**. Wait until it finishes, so that ClassGuard knows the new unit.
2. Open **Policies & Safety > Policies** and click **New Policy**. Name it `Chromebook Test` and click **Create**. The policy opens.
3. On the tab **Settings**, under **YouTube Restricted Mode**, choose **Strict**. Under **Addresses Made of Numbers**, check **Block Addresses Like 203.0.113.7**. Click **Save Settings**. If a setting is gray, click **Set Here** above it first. It then no longer follows the policy of the level above.
4. On the tab **Websites**, under **Blocked**, click **Add Blocklist or Websites**. Type `example.com` and click **Add**.
5. On the tab **Applied To**, choose **Organizational Unit (OU)** under **Apply To**. Pick the test unit from the list and click **Assign**.

## 9. Make a Test Class

1. Open **Overview > Classes** and click **New Class**. Name it `ClassGuard Test`, leave yourself as the teacher, and click **Create Class**.
2. On the tab **Students**, click **+ Add Students**. Type the test student's email address, click **Add 1 student**, then **Done**. **Not in ClassGuard yet** means that the sync in part 8 hasn't brought the account in.

If **Passive Mode** is on, ClassGuard blocks nothing until you add this class to it. Everyone else stays passive.

1. Open **Policies & Safety > Passive Mode**. Leave it on.
2. In the box **Test Classes**, click **Add a Class**. Find `ClassGuard Test`, click **Add**, then **Done**.
3. The top of the page now says that ClassGuard **only blocks websites for your test classes**.

## 10. Check the Chromebook

1. Sign in with the test student account. If it was signed in already, sign out and in again.
2. Type `chrome://policy` in the address bar, press Enter, and click **Reload policies**. Wait a minute.
3. Click the puzzle piece at the top right of Chrome, then **ClassGuard**. The small window shows the student's email address, **Policy Mode: Active** with `Chromebook Test`, **Server Connection: Connected**, and the version of the extension.

The version should match the one at your **Update URL**. Open that address in a browser: it is the `version` in the line with `updatecheck`.

**If something is different**
- **ClassGuard isn't listed:** wait 10 minutes and repeat step 2. Then check part 6.
- **Not signed in:** part 4 hasn't arrived yet. ClassGuard tries again every minute by itself.
- **Another policy name:** check parts 3 and 8, and click **Sync Policy** in the small window. Without **Policy Inheritance**, a policy for the student or one of their groups comes before the one for the unit.
- **Polling instead of Connected:** the extension works, but class actions such as **Lock** arrive more slowly. Check that nothing between the Chromebook and ClassGuard blocks WebSocket connections.
- **The other filter still works:** part 5 hasn't arrived yet. Sign out and in again.

## 11. Try It

Keep ClassGuard open on your own computer, and do these on the Chromebook in this order.

**Websites**
1. Open `wikipedia.org`. It opens.
2. Open `example.com`. ClassGuard shows **This Site Is Blocked**.
3. Open `http://8.8.8.8`. ClassGuard's block page shows.
4. Open YouTube and the menu under the profile picture. Restricted Mode is on and can't be turned off.

**Ways around it**
1. Press Ctrl + Shift + N. No incognito window opens.
2. Press Search + Esc. If the task manager opens, **End process** can't be clicked.

**Asking for a website**
1. On the block page of `example.com`, ask for the website and click **Send Request**.
2. In ClassGuard, open **Policies & Safety > Unblock Requests**. The request is under **Pending**. Click **Approve**, choose **Only** with the student's name, and click **Approve and Open**.
3. `example.com` opens on the Chromebook within about a minute.
4. On the tab **Open Now**, click **Close**. `example.com` is blocked again within about a minute.

**In class**
1. Open `ClassGuard Test` under **Overview > Classes**. Under **Which filter?**, choose **List Websites Now…**. In the window that opens, choose **Allow Only These Websites**, add `wikipedia.org` and click **Start Class**. Wikipedia opens, and other websites show **Website Not Allowed During Lesson**.
2. Click **Lock**. The screen is covered and shows your name. It stays covered in new tabs and windows, and after you close and open the lid.
3. On your computer, switch the menu to **Teacher** and open **Classroom > My Override Code**. Click **Show**, or **Make My Code** the first time. On the Chromebook, click **Teacher Override**, type the code and press Enter. The screen opens.
4. In the class, click **More Actions > Lockdown Test**. Enter a page on `wikipedia.org` and 2 minutes, and click **Start Lockdown Test**. Only that page works, and it ends by itself.
5. Click **End Class** and confirm. Other websites open again within about a minute.

**Somewhere else**
1. Repeat the website checks at home or on a hotspot. The results are the same.
2. Open `example.com` on a Chromebook of a student who isn't in the test. It opens, because only the test unit has the policy.

## 12. Roll It Out

Go on one school or grade at a time, and wait a few days between them. For each organizational unit:

1. Assign the policy those students should get, as in part 8. Without one, they get the district default policy.
2. Allow the sign-in for the unit. Under **Manage App Access**, click the app and add the unit as **Trusted**.
3. Install ClassGuard on the unit, as in part 6. Settings on a unit also reach the units inside it.
4. Set the settings in part 7.
5. If **Passive Mode** is on, leave your other filter on for these students. ClassGuard then only records what it would have blocked. To let ClassGuard do the blocking, add the students' classes as test classes, and take the unit out of the other filter as in part 5.

After a few days, open **Device Fleet > Unprotected Devices**. It lists Chromebooks that students use without a working ClassGuard extension.

**When every student is done:** check the results under **Passive Mode**, turn it off, and then take the other filter off the last units. In that order, no student is without a filter in between.

## Undo It

**For the test student:**
1. In ClassGuard, open **Policies & Safety > Passive Mode**. Under **Test Classes**, click **Remove** beside the class.
2. In Google Admin, move the test student back to their old unit, as in part 3. The other filter and all other settings come back with it.

**For a whole unit:** open **Devices > Chrome > Apps & extensions > Users & browsers** and select the unit.
1. Click the other filter's extensions one by one and click **Inherit**. Do this first, so that students keep a filter.
2. Click ClassGuard. Click **Inherit** if the unit above doesn't install it. Otherwise, choose **Block**.

Changes in Google Admin reach a Chromebook when it is online, or at the next sign-in.$kb$,
  '{}', '0.79.1')
ON CONFLICT (slug) DO NOTHING;

-- Policies: the Google Admin settings are in the guide.
UPDATE kb_articles SET content_version = '0.79.1', updated_at = NOW(), content = replace(content,
  $kb$Close the ways around it in Google Admin, under **Devices > Chrome > Settings**, with the student OU selected:

1. **User experience > Sign-in to secondary accounts:** choose **Allow users to only sign in to the Google Workspace domains set below** and enter the same domains. This covers accounts added to the Chromebook itself.
2. **User experience > Browser guest mode:** prevent guest logins.
3. **Security > Incognito mode:** disallow it.
4. Stop students from adding Chrome profiles: set the Chrome policy `BrowserAddPersonEnabled` to false.

On Macs managed with an MDM, set the same things with the Chrome policies$kb$,
  $kb$On Chromebooks, also close the ways around it in Google Admin: accounts added to the Chromebook itself, guests and incognito windows. The steps are in **Chromebook Setup**, under "Close the Ways Around It".

On Macs managed with an MDM, use the Chrome policies$kb$)
WHERE slug = 'policies' AND position($kb$4. Stop students from adding Chrome profiles: set the Chrome policy$kb$ IN content) > 0;

UPDATE kb_articles SET content_version = '0.79.1', updated_at = NOW(), content = replace(content,
  'turn the other filter off for the same students.',
  'turn the other filter off for the same students. **Chromebook Setup** has the steps, with a first test on one student.')
WHERE slug = 'passive-mode' AND position('turn the other filter off for the same students.' IN content) > 0;

UPDATE kb_articles SET content_version = '0.79.1', updated_at = NOW(), content = replace(content,
  'the Chrome extension and YouTube categories.',
  'the Chrome extension and YouTube categories. To put the extension on Chromebooks, follow **Chromebook Setup**.')
WHERE slug = 'integrations' AND position('the Chrome extension and YouTube categories.' IN content) > 0;

UPDATE kb_articles SET content_version = '0.79.1', updated_at = NOW(), content = replace(content,
  $kb$Check in Google Admin that the extension is installed by force for that student's organizational unit.$kb$,
  $kb$Check in Google Admin that the extension is installed by force for that student's organizational unit, as described in **Chromebook Setup**.$kb$)
WHERE slug = 'unprotected-devices';

UPDATE kb_articles SET content_version = '0.79.1', updated_at = NOW(), content = replace(content,
  'to turn them back on or deprovision them.',
  'to turn them back on or deprovision them. To put ClassGuard on Chromebooks, follow **Chromebook Setup**.')
WHERE slug = 'device-fleet' AND position('to turn them back on or deprovision them.' IN content) > 0;
