-- Help article for limiting Google accounts (v0.40.0). As in migration 107, only
-- updated while it still has its shipped text, so a school's edits are kept.

UPDATE kb_articles SET content_version = '0.40.0', updated_at = NOW(), content = content || $kb$

**Google Accounts**, also under **Safety Options**, controls which Google accounts students can use. It's off by default. Turn on **Only allow school Google accounts** and list your school's domains. If staff and students have different domains, students only need theirs. While it's on:

- Google refuses personal accounts and other schools' accounts in Gmail, Drive, Docs, Classroom and its other sites.
- Google Search, files that other people share with the student, and **Sign in with Google** on other websites keep working with the school account.
- Staff aren't affected, because policies apply to student accounts only. They can still add another account inside their school Chrome profile.
- YouTube isn't part of Google's limit. A student who already signed in there with a personal account may stay signed in until they sign out.

ClassGuard enforces this in Chrome wherever its extension runs. Close the ways around it in Google Admin, under **Devices > Chrome > Settings**, with the student OU selected:

1. **User experience > Sign-in to secondary accounts:** choose **Allow users to only sign in to the Google Workspace domains set below** and enter the same domains. This covers accounts added to the Chromebook itself.
2. **User experience > Browser guest mode:** prevent guest logins.
3. **Security > Incognito mode:** disallow it.
4. Stop students from adding Chrome profiles: set the Chrome policy `BrowserAddPersonEnabled` to false.

On Macs managed with an MDM, set the same things with the Chrome policies `AllowedDomainsForApps` (domains separated by commas), `BrowserGuestModeEnabled` = false, `IncognitoModeAvailability` = 1 and `BrowserAddPersonEnabled` = false. On Macs that staff use too, apply them only to students' devices.$kb$
WHERE slug = 'policies' AND md5(content) = 'a256898aa973027be498d26b2c0aef41';
