-- Help article for v0.26.1: what a backup leaves out, and the restore steps.
-- As in migration 107, only updated while it still has the text ClassGuard
-- shipped, so a school's edits are kept.
UPDATE kb_articles SET content_version = '0.26.1', updated_at = NOW(), content =
  $kb$Encrypted export and import of the full system configuration, for migrating to new hardware or recovering from a lost server.

**Manual export** downloads an encrypted `.cgbk` file protected by a passphrase you choose. There is no way to recover the file without that passphrase.

**Scheduled backups** (superadmin-only) run automatically on the primary server — daily or weekly at a configured time — and old files are pruned to a configurable keep-N retention. Set the encryption passphrase and schedule in the Scheduled Backups section; the file table lets you download or delete stored backups, and **Back Up Now** creates one on demand. Scheduled files always include the server identity keys, so a restore from one is complete — and for the same reason, access to them is superadmin-only. Backups are stored on the server itself: download copies somewhere safe regularly, since a backup that only exists on the machine it's meant to rebuild won't survive losing that machine.

**What a backup leaves out:**

- Activity history, such as browser history, DNS logs, screenshots, chat, reports and audit logs. A full copy of the database keeps these, except screenshots and chat files. See section 8 of `DEPLOYMENT.md`.
- Data that a sync or lookup brings back, such as website categories and Mosyle or Snipe-IT devices.
- Your own edits to help articles, and slide pictures in ClassPulse lessons. Keep your own copies of these.
- The pairing with a standby server.

Restore is **fresh-server-only by design** — it's meant for standing up a replacement server, not for merging or rolling back state on a server that's already running and actively in use.

**To restore on a new server:**

1. Install ClassGuard at the same version as the backup or newer, and finish the setup page with a temporary admin account.
2. Restore the file here before you add or sync anything. The accounts from the backup replace the temporary one, so sign in with your own account afterwards.
3. Run the commands the page shows on the server. They put back the keys that keep people signed in and Chromebooks connected.
4. Check that your domain name points to the new server, and issue a new TLS certificate if there isn't one yet.
5. Run your syncs, and add the standby server again if you had one.$kb$
WHERE slug = 'backup-restore' AND md5(content) = '6fafdca5ccbee49017b0b5982a1ceda8';
