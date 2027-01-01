-- Help articles for restore points (v0.45.0). Only updated while they still have
-- their shipped text, as in migration 107.

UPDATE kb_articles SET content_version = '0.45.0', updated_at = NOW(), content = replace(
  $kb$Go back to how ClassGuard was before an update, or keep an encrypted copy of the configuration for new hardware or a lost server.

**Restore points** are for going back on the same server. Each one is a full copy: the ClassGuard version and everything in the database, activity history included.

- One is made before every update. If that fails, the update stops before it changes anything. The last three automatic ones are kept.
- **Make one now** saves one at any time, such as before a big cleanup. It starts within about a minute, and stays until someone deletes it.
- They stay on the primary server and aren't a copy for when that server is lost. Use the encrypted backups below for that.

**To go back** (superadmin-only):

1. Click **Go back to this** next to a restore point and type RESTORE.
2. Wait. It takes several minutes, and the site stops answering for a minute or two near the end. The page shows each step and reconnects by itself.
3. Reload the page when it's done. A standby server switches to the same version by itself within a few minutes.

Everything since that moment goes back, including settings, people, passwords and activity. The current state is saved as a new restore point first, so you can undo it the same way. If something goes wrong, ClassGuard puts back what you had. DHCP leases, screenshots and chat files stay as they are, and so does Passive Mode, except in versions before 0.42, which don't have it. Going back works to the same version too, which only brings back the data.

If the site doesn't load after an update, do it on the server: see section 8 of `DEPLOYMENT.md`.

The rest of this page is about the encrypted backups.

$kb$ || content,
  $kb$Encrypted export and import of the full system configuration, for migrating to new hardware or recovering from a lost server.

$kb$, '')
WHERE slug = 'backup-restore' AND md5(content) = '163a2b9e1fd2ef5bfc3648d969c94b94';

UPDATE kb_articles SET content_version = '0.45.0', updated_at = NOW(), content = replace(content,
  $kb$**Progress.** While$kb$,
  $kb$- Before anything changes, a restore point is saved, so you can go back to the version you had. See **Backup & Restore**. If it can't be saved, for example because the disk is full, the update stops and **Update history** says why.

**Progress.** While$kb$)
WHERE slug = 'system-updates' AND md5(content) = 'd46dc9005c6b02a9ccc75a80f3d059ab';
