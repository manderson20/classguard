-- Each server's own certificate, which the others recognize it by.
-- See backend/src/services/clusterLink.js.
ALTER TABLE nodes ADD COLUMN IF NOT EXISTS tls_cert TEXT;
