-- Help articles, only if they still have the text ClassGuard shipped (see 107).
UPDATE kb_articles SET content_version = '0.59.0', updated_at = NOW(),
  content = replace(replace(content,
    $kb$- Each server starts within about a minute of the scheduled time, or of clicking **Update now**. It restarts its services, so DNS lookups on that server stop for a few seconds.$kb$,
    $kb$- Servers update one at a time, the primary first. The next one starts within about a minute after the one before it has finished and answers DNS again. DNS and Wi-Fi sign-in keep working on the other servers, as long as your devices and access points know more than one server.
- If the update fails on one server, the servers after it don't start and keep their version. Solve the problem, then click the update button again. Servers that already have the new version are skipped.
- A server that is switched off doesn't hold up the others. It updates when it's back.
- DHCP runs on the primary server only, so new devices get no address while that server restarts. Devices that have an address keep it.$kb$),
    $kb$Click **Cancel** next to a server to stop an update that hasn't started, or before picking a different time.$kb$,
    $kb$Click **Cancel** next to a server to stop an update that hasn't started, or before picking a different time. The other servers continue.$kb$)
WHERE slug = 'system-updates' AND md5(content) = 'a49fd201728467189de4035ef68337c8';

UPDATE kb_articles SET content_version = '0.59.0', updated_at = NOW(),
  content = replace(content,
    $kb$Never promote one while the old primary is still running: both would then accept changes, and one set would be lost.$kb$,
    $kb$Never promote one while the old primary is still running: both would then accept changes, and one set would be lost. While the primary is being updated, automatic promotion waits up to 20 minutes for it.$kb$)
WHERE slug = 'ha-cluster' AND md5(content) = '9d1988c3a7f2b70925d74975fcb2f443';
