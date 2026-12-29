-- Staff can't be locked out of their own Mac. See services/neverLocked.js.
-- The setup screen skips macOS administrators unless this is on.
ALTER TABLE mac_app_config  ADD COLUMN IF NOT EXISTS gate_administrators BOOLEAN NOT NULL DEFAULT false;
-- Macs an admin chose to leave alone.
ALTER TABLE mac_app_devices ADD COLUMN IF NOT EXISTS never_cover BOOLEAN NOT NULL DEFAULT false;

-- Restrictions that were put on staff before the server refused them.
UPDATE penalty_box SET released_at = NOW()
WHERE released_at IS NULL AND student_id IN (SELECT id FROM users WHERE role <> 'student');
UPDATE lockdown_sessions SET status = 'ended', ended_at = NOW()
WHERE status = 'active' AND student_id IN (SELECT id FROM users WHERE role <> 'student');

-- As in migration 107, only updated while it still has the text ClassGuard
-- shipped, so a school's edits are kept.
UPDATE kb_articles SET content_version = '0.34.0', updated_at = NOW(), content =
  replace(replace(content,
    $kb$From version 0.4.0, the setup screen never covers a Mac while an administrator of that Mac is signed in, so nobody locks themselves out. Students need standard accounts to see it.$kb$,
    $kb$**Staff don't get locked out.** The setup screen never covers:
- a Mac that Mosyle or Snipe-IT assigns to a ClassGuard staff account. ClassGuard matches the email address. If one of them assigns it to a student, it counts as a student's Mac.
- a Mac assigned to someone in a Google OU that is set to **Lock screens: Never** under **Integrations > Google Workspace > Rules by OU**. That setting also stops screen locks, Penalty Box and lockdown tests for those accounts. Only super admins can change it.
- a Mac you mark **Never cover** in the list.
- any Mac while an administrator of that Mac is signed in. This needs version 0.4.0 of the app and also works offline. If your students have administrator accounts, turn on **Also cover Macs while an administrator is signed in**.

The first three come from the server. A Mac that restarts without reaching it can still be covered, unless an administrator is signed in. The staff unlock code gets you past that.$kb$),
    $kb$whether it has the profile$kb$,
    $kb$when the setup screen covers it, whether it has the profile$kb$)
WHERE slug = 'mac-app' AND md5(content) = '3e4f939c772609e7fa2a066c3011a273';
