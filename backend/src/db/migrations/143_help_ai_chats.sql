-- Help for AI Chats (v0.37.0), and a correction to AI Classifier. As in
-- migration 107, existing articles are only updated while they still have
-- their shipped text.

INSERT INTO kb_articles (slug, title, category, content, page_paths, content_version) VALUES (
  'ai-chats', 'AI Chats', 'Policies & Safety',
  $kb$Records what people type into AI websites in school-managed Chrome, and on some sites the replies, and flags the ones a person should look at. It monitors. It doesn't block: whether students can open an AI site is still set in their policy.

**Recording is off until you turn it on**, under **Settings**, separately for students and staff. ClassGuard asks you to confirm that people have been told, and keeps your name and the time. While it's on, a short notice appears on AI sites. Someone counts as staff if their ClassGuard account isn't a student account, so check that staff accounts are set correctly before turning on student recording.

**What is recorded**

| Service | Messages | Replies |
|---|---|---|
| ChatGPT | Yes | Yes |
| Gemini | Yes | Yes |
| Claude | Yes | Yes |
| Google AI Mode | Yes | No |
| Microsoft Copilot | Yes | No |
| Grok | Yes | No |

It works whichever AI account the person uses, because it reads the page. It only reads what is sent while recording is on: older chats, and text that is typed but not sent, are left alone.

**What isn't recorded:** pictures, voice chats, uploaded files, suggested questions that are clicked instead of typed, AI apps, AI built into other sites or into Chrome, other browsers, and devices without the ClassGuard extension.

**How chats are flagged.** Fixed words and phrases, checked on your own server. No AI is used and nothing is sent anywhere.

- **Urgent:** self-harm, threats, weapons, or abuse, and any reply that gives a crisis line.
- **Review:** sexual content, drugs, hate speech, bullying, getting around the filter, and private information. Your own words under **Safety Alerts > Flagged Keywords** count here too.

The rules miss things that are worded differently, and they flag some harmless schoolwork. Read the whole chat before acting on a flag, and don't treat an unflagged chat as checked by a person.

**Alerts.** People who may read a chat see a banner when one is urgent. The addresses under **Settings** get an email right away for urgent chats, and a reminder each morning while any flagged chat is waiting. Neither includes a name or what was typed.

**Reviewing.** Open a chat, read it, and choose **No concern**, **Follow up** or **Resolved**. A reviewed chat comes back to the list if something new in it is flagged.

**How long chats are kept.** Ordinary chats are deleted after 30 days, and flagged ones a year after they're resolved. You can change both. A flagged chat that is waiting or being followed up is kept until someone finishes with it. Chats aren't included in configuration backups.

**Privacy.** What was typed is encrypted in the database. The list never shows it, every chat that is opened is recorded in **Device View Audit**, and nobody can open their own chats.

**If replies stop.** AI sites change their design. When ClassGuard can't read replies from a service any more, this page says so. Messages are still recorded and checked.

**Permissions**, all marked sensitive, so only super admins have them until you add them to a role:

- **AI chats: students** and **AI chats: staff** are separate. View opens chats, Edit reviews them, and Delete removes them.
- **AI chat recording** changes the settings and doesn't show any chats.$kb$,
  ARRAY['/admin/ai-chats'], '0.37.0'
) ON CONFLICT (slug) DO NOTHING;

UPDATE kb_articles SET content_version = '0.37.0', updated_at = NOW(), content = content || $kb$

**What leaves your server.** To classify a website, only its domain name is sent to the AI provider you choose. If that provider is **Claude** or **OpenAI**, ClassGuard also sends it the student screenshots taken because of a flagged keyword or a blocked page, for a second opinion. Those can show a student's name and what was on their screen. **Ollama** never receives screenshots.$kb$
WHERE slug = 'ai-classifier' AND md5(content) = '3c1c21338437eb864a037c2cf970cf89';

UPDATE kb_articles SET content_version = '0.37.0', updated_at = NOW(), content = content || $kb$

It also records every time someone opens, reviews or deletes an AI chat, for students and staff.$kb$
WHERE slug = 'device-view-audit' AND md5(content) = 'a4857d3fdec4f6712f370594f8fa6928';
