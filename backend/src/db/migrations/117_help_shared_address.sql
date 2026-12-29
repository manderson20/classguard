-- Help article for the shared address status on HA Cluster (v0.28.0). As in
-- migration 107, only updated while it still has its shipped text, so a
-- school's edits are kept.

UPDATE kb_articles SET content_version = '0.28.0', updated_at = NOW(), content = replace(content,
  $kb$Failover uses `nopreempt`$kb$,
  $kb$**Shared Address** shows which server holds the shared IP address right now, and whether each server uses the saved VRRP settings and password. The password itself is never shown. Every server checks itself once a minute, and the list covers however many servers you have. Exactly one server should hold the address. The page warns you when:
- More than one server holds it. They probably can't see each other's VRRP messages, so check the network between them.
- No server holds it, so nothing answers on that address.
- A server's settings or password differ from the saved ones. A change you've just saved shows as **Change on its way** for the first few minutes.
- keepalived isn't running on a server, so it can't take over.

A server that is switched off, or hasn't reported for a few minutes, is listed with the reason.

Failover uses `nopreempt`$kb$)
WHERE slug = 'ha-cluster' AND md5(content) = '4b87d060d0c43c8c216aa3253e3dbf25';
