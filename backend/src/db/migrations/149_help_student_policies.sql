-- Only student accounts get a policy in Chrome (v0.39.1). Only updated while
-- the article still has its shipped text, as in migration 107.

UPDATE kb_articles SET content_version = '0.39.1', updated_at = NOW(), content = replace(content,
  $kb$- A policy for students or staff works in Chrome, at school and away. There it blocks$kb$,
  $kb$- A student policy works in Chrome, at school and away. Only student accounts get one: staff are filtered only by the DNS Network Policy, so a policy assigned to staff does nothing in Chrome. In Chrome a policy blocks$kb$)
  || $kb$

**Testing without blocking.** **Dry Run Mode**, under **System**, turns off every policy's block rules for up to 4 hours, on the school network and in students' Chrome.$kb$
WHERE slug = 'import-websites' AND md5(content) = 'a64b99bbc66e184f0c15e915475358f0';
