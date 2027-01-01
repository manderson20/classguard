-- Access points and switches found through a network controller were switched
-- off here when they happened to be offline during a sync, and then stayed
-- locked out. A sync no longer does that; this brings back the ones it dropped.
UPDATE radius_nas SET is_active = true, updated_at = NOW()
WHERE NOT is_active AND description LIKE 'Auto-discovered %';

-- FreeRADIUS has its own secret now (services/radiusSecret.js). The server's own
-- one only has to keep working where RADIUS may have been set up before.
INSERT INTO settings (key, value)
SELECT 'radius_old_secret_off', 'true'
WHERE NOT EXISTS (SELECT 1 FROM radius_nas) AND NOT EXISTS (SELECT 1 FROM radius_auth_log)
ON CONFLICT (key) DO NOTHING;

-- Help article, only if it still has the text ClassGuard shipped (see 107).
UPDATE kb_articles SET content_version = '0.61.0', updated_at = NOW(),
  content = replace(replace(content,
    $kb$Google sign-in needs **Secure LDAP** under **Integrations > Google Workspace**.$kb$,
    $kb$Google sign-in needs **Secure LDAP** under **Integrations > Google Workspace**.

- On the device, choose **TTLS** with **PAP** or **GTC**. iPhones, iPads and Macs choose it by themselves. PEAP can't work, because Google never gives out what it needs.
- Google's certificate for Secure LDAP expires after a few years, and Google sign-in stops with it. This page and the Secure LDAP page warn you from 30 days before. Make a new certificate in Google Admin, upload it under **Secure LDAP**, and remove the old one from Google once the new one works.$kb$),
    $kb$so sign-ins keep working when another server takes over.$kb$,
    $kb$so sign-ins keep working when another server takes over. Every server can check sign-ins by itself, with its own copy of your devices, policies and Google certificate. The certificate is stored encrypted. Sign-ins on a standby server appear in the **Sign-in Log** a few seconds later, or once the primary server is back.

To test a standby server, open ClassGuard at that server's own address and click **Re-test connection** on the **Secure LDAP** page.

FreeRADIUS has its own password for asking ClassGuard about sign-ins. If you set up RADIUS before version 0.61.0, this page shows a notice until you stop accepting the old one. It says what to check first.$kb$)
WHERE slug = 'radius' AND md5(content) = 'a14b10e9b7f874b08d39f5e70bccf793';
