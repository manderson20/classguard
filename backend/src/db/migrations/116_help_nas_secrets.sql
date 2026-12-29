-- Help article for changing NAS secrets in bulk (v0.27.0). As in migration 107,
-- only updated while it still has the text ClassGuard shipped, so a school's
-- edits are kept.

UPDATE kb_articles SET content_version = '0.27.0', updated_at = NOW(), content = replace(content,
  $kb$**Certificates** lets managed Macs$kb$,
  $kb$**NAS Clients** lists the access points and switches allowed to ask ClassGuard about sign-ins. Each shares a secret with ClassGuard, and it has to match on both sides. **Change shared secret** gives all of them, or all from one vendor, the same new secret:

- **UniFi:** the RADIUS profile on the controller is changed too, so there's nothing to do on each device. This covers every profile that points at ClassGuard. If the controller can't be reached or refuses, nothing is changed on either side.
- **Other vendors:** enter the new secret on the equipment, or in its own controller, yourself. Sign-ins through it fail until you do.

New sign-ins can fail for a minute or two during the change. The button needs the **Change NAS secrets in bulk** permission.

**Certificates** lets managed Macs$kb$)
WHERE slug = 'radius' AND md5(content) = '0c786e96a4f810dab49d46424d59f5ee';
