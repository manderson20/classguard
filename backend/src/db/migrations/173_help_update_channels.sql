-- Help text for choosing between stable and development versions (v0.50.0).
-- Only while the article still has the text ClassGuard shipped.
UPDATE kb_articles SET content_version = '0.50.0', updated_at = NOW(), content = replace(content,
  $kb$**What happens.**$kb$,
  $kb$**Choose which versions you get.** Under **Versions this server gets**, a super admin picks one:

- **Stable:** versions that were tried on a development server first. Use this for servers your school depends on. New servers start here.
- **Development:** every new version as soon as it exists. Use this for a separate test server, because things can break.

The choice counts for every server in the cluster. It installs nothing by itself, and you can't change it while an update is scheduled or running.

ClassGuard never installs a lower version as an update. If you switch to Stable while your version is newer, you keep it until Stable has a newer one. To go back sooner, use a restore point under **Backup & Restore**.

**What happens.**$kb$)
WHERE slug = 'system-updates' AND md5(content) = 'c04f6c7d4dfab93a0fe86769873d4b52';
