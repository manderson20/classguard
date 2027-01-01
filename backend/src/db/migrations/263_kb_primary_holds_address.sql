-- High Availability article: the primary takes the shared address back. Replaces
-- shipped sentences, and does nothing where those were edited.
UPDATE kb_articles SET content_version = '0.68.1', updated_at = NOW(), content = replace(content,
  $kb$**After a failover,** the first server doesn't take the address back by itself when it returns. That is on purpose, so the address doesn't jump back and forth.$kb$,
  $kb$**After a failover,** the primary takes the address back by itself, once it has worked for about 10 seconds. The address is away for a few seconds each time it moves, also when the primary is updated. If the primary stops, the working standby with the highest number under **Failover order** takes over. This needs **Fail over if the ClassGuard API stops responding** to stay on. An old primary that another server took over from doesn't take the address back.$kb$)
WHERE slug = 'ha-cluster' AND position($kb$the first server doesn't take the address back by itself$kb$ IN content) > 0;
