-- Dry Run Mode is now part of Passive Mode, which can end by itself (v0.48.0).
-- Only replaces the shipped sentences.
DELETE FROM kb_articles WHERE slug = 'dry-run';

UPDATE kb_articles SET content_version = '0.48.0', updated_at = NOW(), content =
  replace(replace(replace(replace(content,
    'Runs ClassGuard beside another filter, for as long as you like. ClassGuard records what it would have blocked, without blocking it, so you can adjust your policies before you switch.',
    'ClassGuard records what it would have blocked, without blocking it. Run it beside another filter for as long as you like, to adjust your policies before you switch. Or turn it on for a short time, to find out whether ClassGuard is what''s stopping something from working.'),
    '**Only use it while another filter protects your students.** With Passive Mode on, ClassGuard blocks no websites, except for test classes.',
    '**Without another filter, students can open anything while it''s on.** ClassGuard blocks no websites then, except for test classes. If you''re only troubleshooting, choose the shortest time that will do.'),
    'It has no end date and stays on through restarts and updates, on every server of a cluster.',
    'Under **How long**, choose 30 minutes, 1, 2 or 4 hours, and blocking starts again by itself. Or choose **Until I turn it off**: then it stays on through restarts and updates. Either way it covers every server of a cluster. While it''s on, **Change end time** gives it a new end, or none.'),
    ' **Dry Run Mode**, under System, is the short version for troubleshooting: it ends by itself after at most 4 hours.',
    ' Under **DNS Logs**, lookups that would have been blocked are marked **would block**.')
WHERE slug = 'passive-mode';

UPDATE kb_articles SET content_version = '0.48.0', updated_at = NOW(), content =
  replace(content,
    '**Dry Run Mode**, under **System**, turns off every policy''s block rules for up to 4 hours, on the school network and in students'' Chrome.',
    '**Passive Mode** turns off every policy''s block rules, on the school network and in students'' Chrome, for up to 4 hours or until you turn it off.')
WHERE strpos(content, '**Dry Run Mode**, under **System**, turns off') > 0;
