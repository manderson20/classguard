-- Approving an unblock request now opens the site.
-- Only updates articles that still have the shipped text.

UPDATE kb_articles SET content_version = '0.51.0', updated_at = NOW(), content = replace(replace(content,
  $kb$- **Open it for a while:** click **+ Code** and choose how long, from 30 minutes to 3 days. Give the code to the student, who enters it on the block page. It works once, on the device where they enter it. Categories that schools must block by law (CIPA, the Children's Internet Protection Act) can't be opened this way.
- **Open it for good:** add the site to the **Allow / Block** tab of the right policy. **Approve** marks the request as approved, but doesn't change any policy.$kb$,
  $kb$- **Open it:** click **Approve**. Choose who can open the site (the student, their whole class, or another class, group or student) and for how long, from 1 hour to until someone closes it. It opens within about a minute. It stays closed during a Focus lesson, the Penalty Box or a lockdown test.
- **Open it on one device:** click **+ Code** and choose how long, from 30 minutes to 3 days. Give the code to the student, who enters it on the block page. It works once, on the device where they enter it.
- **Open it for everyone on a policy:** add the site to the **Allow / Block** tab of that policy.$kb$),
  $kb$The reason you enter isn't shown to the student.$kb$,
  $kb$The reason you enter isn't shown to the student.

**Open now** lists the sites that are open because a request was approved. Click **Close** to end one early.

Categories that schools must block by law (CIPA, the Children's Internet Protection Act) can't be opened with **Approve** or a code. If a site is in the wrong category, correct it under **Categories** first.

On the school network, a site opens on devices where the person is signed in to Chrome with the ClassGuard extension.$kb$)
WHERE slug = 'unblock-requests' AND md5(content) = '8fb4e922738e6a70556f90d03c9637f5';
