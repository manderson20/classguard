-- Invites for new servers are stored as a hash from now on, and only a super
-- admin can make one. Any given out before this stop working.
UPDATE ha_invite_tokens SET expires_at = LEAST(expires_at, NOW())
WHERE used_at IS NULL;

UPDATE ha_invite_tokens SET token = encode(sha256(convert_to(token, 'UTF8')), 'hex');

-- Changing and removing servers takes a super admin now, so High Availability
-- is a page to look at for everyone else.
DELETE FROM custom_role_permissions WHERE permission_key IN ('ha_monitoring.edit', 'ha_monitoring.delete');
