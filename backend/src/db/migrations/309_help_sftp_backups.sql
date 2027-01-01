-- The settings of the SFTP copies are made when they are first saved. Only help changes here.
UPDATE kb_articles SET content_version = '0.73.3', updated_at = NOW(), content = content || $kb$

## Copies on an SFTP Server

Under **Backup & Restore > Scheduled Backups**, ClassGuard can send each backup to another computer, such as a NAS. Only super admins see this.

1. On the SFTP server, make an account and a folder that only ClassGuard uses.
2. In ClassGuard, turn on **Send copies** and enter the server, user name and folder. Sign in with a password, or choose **Key made by ClassGuard**, save, and add the shown line to the account's `authorized_keys`.
3. Press **Test**. The first time, ClassGuard shows the fingerprint of the server's key. Compare it with the server's own, then press **Accept and Test**. The password isn't sent before you accept.

- The files are encrypted with the backup passphrase. Keep it somewhere outside ClassGuard: without it nobody can open them.
- ClassGuard keeps as many backups there as you choose, and the newest two screenshot files. With 0 it deletes no backups.
- If the server can't be reached, ClassGuard tries again every hour, shows the reason on the page, and warns in Zabbix.
- If the server's key changes, the copies stop until you accept the new one.
- To restore, download the file from the SFTP server and use it under **Restore**, like any other backup. Sending copies is off after a restore. Turn it on again if the new server replaces the old one. If both stay in use, give each its own folder.
$kb$
WHERE slug = 'backup-restore' AND strpos(content, '## Copies on an SFTP Server') = 0;
