INSERT INTO kb_articles (slug, title, category, content, page_paths, content_version) VALUES (
  'self-harm-detection', 'Self-Harm Detection', 'Policies & Safety',
  $kb$Checks what students type and search for in school-managed Chrome for signs of self-harm, and tells the people you chose. It is off until an administrator accepts the notice.

**It will miss things.** ClassHawk looks for fixed words and phrases. No alert does not mean a student is safe. It doesn't replace staff, your crisis procedures or emergency services, and ClassHawk doesn't contact emergency services. If someone may be in danger now, call 911.

**Before you turn it on**
1. Have your district's attorney read the notice, and decide what to tell students and families.
2. Under **Safety Alerts > Alerting**, add the people of each school and the District List.
3. Under **Settings > Communications**, set up the mail server and send a test email.
4. Decide who checks alerts at night, on weekends and during breaks. ClassHawk sends the emails, but it can't make anyone read them.

**Turning it on.** Open **Safety Alerts > Self-Harm Detection**, click **Turn On**, read the notice and accept it. ClassHawk keeps your name, the time and the exact words. If a later version changes the words, the page asks someone to accept them again. Detection stays on meanwhile.

**What is checked**
- searches on Google, Bing, YouTube and other common search sites
- typing on websites, including email and posts, when the student pauses. Words they delete or never send are checked too
- words on a page, from your **Flagged Keywords** list. With detection on, self-harm words on a page are only kept as background

Password boxes are never read. The check happens on the student's device, and only the matching passage with a little text around it goes to your server, where it is stored encrypted. No AI and no outside company is involved.

**What isn't checked:** Google Docs, pictures, handwriting, voice, video, iPads, apps outside Chrome, other browsers, personal devices, and languages other than English. AI chats are checked where their recording is on. See **AI Chats**.

**Levels**
- **Urgent:** about the student or a friend, or asking how to do it. An email and a red banner right away.
- **Needs Review:** may be a sign, or a search for help. It waits under **Screenshots**, with one email each morning. Three in a day become urgent.
- **Background:** the subject alone, such as homework about a play. Nobody is told. It is shown beside that student's other alerts.

**Who hears, and when**
1. Right away: the people of the student's school.
2. After the wait you chose under **Alerting**: the District List, if nobody has started on it.
3. After 30 and 60 minutes: everyone gets an email that says **Nobody has responded**.
4. After that: once an hour from the first to the last bell, and each morning at 7:30, until someone starts on it. Without bell schedules, school hours are 8:00 to 4:00 on weekdays.

The emails name the student, but never what they typed. **Start Review**, or assigning the alert to someone, stops them. The banner stays until then. **Hide Here** only hides it for you.

**History.** Each alert keeps a history: when it matched, each email and whether the mail server accepted it, who opened it, who started, and what they decided and wrote. Nobody can edit it in ClassHawk. An accepted email doesn't prove that anyone read it. The history is deleted together with its alert, after the time under **Settings > Screen Time & Retention**.

**Message to the Student.** ClassHawk can show the student a short message with the 988 Lifeline, at most once a day. It is off until you turn it on. Ask your counselors to approve the words, and whether it should appear at all.

**What It Looks For** lists each kind of match, how many alerts it was part of, and how often staff marked them **Not a Concern**. You can turn one off. Be careful with Urgent ones: then nobody is told.

**Permissions.** **Self-Harm Detection** is for the settings. Reading alerts and what was typed takes **Screenshots**, and each time is recorded in **Device View Audit**.$kb$,
  ARRAY['/admin/safety-alerts'], '0.97.0')
ON CONFLICT (slug) DO NOTHING;

-- Only replaces shipped text.
UPDATE kb_articles SET content_version = '0.97.0', updated_at = NOW(), content = replace(content,
  'or **Dismiss** if it was nothing.', 'or **Not a Concern** if it was nothing. An urgent alert also shows its **History**: each email, and who opened it, started and decided.')
WHERE slug = 'screenshots' AND strpos(content, 'or **Dismiss** if it was nothing.') > 0;

UPDATE kb_articles SET content_version = '0.97.0', updated_at = NOW(), content = replace(content,
  '- **Keyword Match:** a word', '- **Typed or Searched:** something the student typed or searched for. See **Self-Harm Detection**.
- **Keyword Match:** a word')
WHERE slug = 'screenshots' AND strpos(content, '**Typed or Searched:**') = 0;

UPDATE kb_articles SET content_version = '0.97.0', updated_at = NOW(), content = rtrim(content, E'\n') || E'\n\n**Self-Harm Detection** checks what students type and search for. It has its own article.'
WHERE slug = 'safety-alerts' AND strpos(content, '**Self-Harm Detection**') = 0;
