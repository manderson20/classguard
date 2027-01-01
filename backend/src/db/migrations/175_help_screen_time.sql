-- Screen Time help article. Only replaces the text ClassGuard shipped.
UPDATE kb_articles SET content_version = '0.48.0', updated_at = NOW(), content =
  $kb$How long each student actively used a school device, with the heaviest users first. Choose the dates at the top. It starts with the last 7 days. Click a student to see each day and the type of device.

**What counts**
- The device is unlocked, and was touched in the last 10 minutes. Your school can choose another time under **Settings**, on the **DNS & Retention** tab.
- A video, a call or a full-screen presentation in front also counts without touching anything, for up to 2 hours.
- Time without internet counts too. It appears once the device is online again.
- Time on two devices at once counts once, so a student's total can be less than the devices added together.

**What is covered**
- **Chromebooks:** the whole device, including Android apps. A video in an Android app stops counting after that time without a touch.
- **Macs:** the whole Mac with the ClassGuard app, or while Chrome is running without it.
- **PCs and personal computers:** while Chrome is running with the student's school account.
- iPads and phones aren't included, and staff aren't recorded.

Screen time is deleted after a year, unless your school chose another time under **Settings**, on the **DNS & Retention** tab.

This page only reports. It doesn't set any limits.

To give a parent a document, open the student from **Users** and click **Generate Parent Filter Report**. It covers screen time and flagged safety events, and leaves out browsing history and screenshots.$kb$
WHERE slug = 'screen-time' AND md5(content) = '82b459652d4f44a276fa70632b3f6122';
