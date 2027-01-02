-- A question that came from the ClassGuard panel in Google Slides: a fingerprint of
-- what it was there, to see whether it changed.
ALTER TABLE classpulse_questions ADD COLUMN IF NOT EXISTS google_hash text;

INSERT INTO kb_articles (slug, title, category, page_paths, content_version, content)
SELECT 'google-slides-panel', 'ClassGuard Panel in Google Slides', category, '{}', '0.89.0', $md$Teachers can add questions to a presentation without leaving Google Slides. ClassGuard turns it into a lesson, questions included.

**For teachers**
1. Open your presentation in Google Slides. Click **Extensions** > **ClassGuard** > **Add Questions**. The panel opens on the right.
2. Click a slide, then the panel. Choose how students answer, write the question, and click **Add to This Slide**.
3. Click **Open in ClassGuard**. The first time, this makes a lesson. After that, it updates the same lesson.

- A small blue label appears beside the slide. It holds the question, so leave it there. Students don't see it. A copy of the slide has a copy of the question.
- Anyone who can open the presentation in Google Slides can see the label and its right answer. Don't share that presentation with students. Share the slides from ClassGuard instead.
- A question you change in the panel changes in ClassGuard with the next update. A question you wrote in ClassGuard is never replaced.
- **Remove Question** takes it out of the lesson too, unless students have already answered it. To delete a question that came from the panel, remove it there, or the next update can bring it back.
- Everything else, such as tries, a rubric or videos, is set in ClassGuard, and stays when you update.

**For admins: set it up once**

You need a Google Workspace super administrator account and about 45 minutes. The panel stays private to your organization, so Google doesn't review it. Google sometimes renames its buttons, so a word can be a little different.

*Part 1: a Google Cloud project only for the panel*
1. Go to **console.cloud.google.com**. Click the project name at the top, then **New Project**. Name it **ClassGuard Panel**, click **Create**, and then select it.
2. Open the menu, then **Cloud overview** > **Dashboard**. Copy the **Project number**. You need it in part 2.
3. Open the menu, then **APIs & Services** > **OAuth consent screen**, and click **Get started**. Use the name **ClassGuard**, choose your support email address, choose **Internal**, add a contact address, and finish.

*Part 2: the panel itself*
1. Go to **script.google.com** and click **New project**. Click the name at the top, and call it **ClassGuard**.
2. Click the gear (**Project Settings**). Check **Show "appsscript.json" manifest file in editor**.
3. On the same page, under **Google Cloud Platform (GCP) Project**, click **Change project**, paste the project number, and click **Set project**.
4. Click **< >** (**Editor**). In ClassGuard, go to **Policies & Safety** > **ClassPulse**, and find **Google Slides Panel**. Click **Copy** beside each file, and replace everything in the file of the same name in Google. For **Panel.html**, first click **+** > **HTML** and type **Panel**.
5. Click **Save** (the disk).

*Part 3: try it in one presentation*
1. Click **Deploy** > **Test deployments**. Click the gear beside **Select type**, and choose **Editor add-on**.
2. Click **Create new test**. Choose **Latest Code**, choose a presentation under **Test document**, and click **Save test**.
3. Select the test and click **Execute**. In the presentation, click **Extensions** > **ClassGuard** > **Add Questions**. Google asks for permission once.
4. Add a question, and click **Open in ClassGuard**. The lesson opens with your question.

*Part 4: publish it for your organization*
1. In Apps Script, click **Deploy** > **New deployment**. Click the gear beside **Select type**, choose **Add-on**, type **First version**, and click **Deploy**. This is version 1.
2. Open **Project Settings** and copy the **Script ID**.
3. Back in the Google Cloud project, search for **Google Workspace Marketplace SDK**, open it, and click **Enable**.
4. Open its **App Configuration** tab. Choose **Private**. You can't change this later. Under installation, choose **Admin Only Install**.
5. Under **App Integrations**, check the **Editor add-on** for **Slides**. Paste the **Script ID** and type version **1**.
6. Under **OAuth Scopes**, add the two addresses that ClassGuard shows under **Google Slides Panel**.
7. Under **Developer Information**, fill in your school's name, website and email address. Save.
8. Open the **Store Listing** tab. Use the name **ClassGuard**, a short sentence for both descriptions, and the pictures that ClassGuard has under **Google Slides Panel**. Google also asks for links to terms of service, a privacy policy and support: use the pages of your school's website.
9. Click **Publish**.

*Part 5: give it to teachers*
1. Go to **admin.google.com**. Open the menu, then **Apps** > **Google Workspace Marketplace apps** > **Apps list**.
2. Click **Install app**, find **ClassGuard** among your organization's own apps, and click **Admin install**.
3. Choose **Certain groups or organizational units**, and choose your staff. Google can take up to 24 hours to show it to everyone.

**If ClassGuard's address changes,** or the release notes say that the panel changed: copy the files again as in part 2, make a new deployment as in part 4, and type the new version number under **App Integrations**.

**What the panel can see.** Only the presentation it is open in. It sends nothing to ClassGuard: ClassGuard reads the presentation when a teacher opens or updates the lesson, with the access it already has for **Use Google Slides**.$md$
FROM kb_articles WHERE slug = 'classpulse'
ON CONFLICT (slug) DO NOTHING;

UPDATE kb_articles SET content = replace(content, '- **Use a PDF** makes each page a slide,',
  $md$  If your school has added the ClassGuard panel, you can also write the questions in Google Slides: see **ClassGuard Panel in Google Slides**.
- **Use a PDF** makes each page a slide,$md$), content_version = '0.89.0', updated_at = NOW()
WHERE slug = 'classpulse' AND position('ClassGuard Panel in Google Slides' IN content) = 0;
