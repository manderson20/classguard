-- Help for how long without a touch counts as screen time. As in migration 107,
-- the article changes only while it still has its shipped text.
UPDATE kb_articles SET content_version = '0.47.0', updated_at = NOW(), content = replace(content,
  $kb$  - **Data Retention:**$kb$,
  $kb$  - **Screen Time and App Use:** how long a student can leave the keyboard, mouse or trackpad alone before counting stops, from 5 to 30 minutes. It's 10 minutes unless you change it. Sleep, a closed lid and a locked screen always stop it right away, and a video or presentation counts for up to 2 hours.
  - **Data Retention:**$kb$)
WHERE slug = 'settings' AND md5(content) = '38ceaca7c6b202aac8fe28580feda83e';
