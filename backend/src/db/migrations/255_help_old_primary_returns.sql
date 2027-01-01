-- High Availability article: what happens when the old primary comes back. It
-- replaces a shipped sentence, and does nothing where that was edited.
UPDATE kb_articles SET content_version = '0.58.5', updated_at = NOW(), content = replace(content,
  $kb$Never promote one while the old primary is still running: both would then accept changes, and one set would be lost. Automatic promotion is safer with three servers, because two have to agree.$kb$,
  $kb$Never promote one while the old primary is still running: both would then accept changes, and one set would be lost. Automatic promotion is safer with three servers, because two have to agree.

**If the old primary comes back** after another server took over, it notices that by itself. It stops giving out addresses over DHCP and gives up the shared address, and this page says so on both servers. Don't change anything on it. To make it a standby, add it again as described below and check both boxes. That replaces its data with a copy from the new primary.$kb$)
WHERE slug = 'ha-cluster';
