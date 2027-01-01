// Which integrations are set up to sync. The Integrations page and the Zabbix
// alarms both ask here, so clearing one's fields turns off both.
const KEYS = [
  'google_service_account_json', 'google_superadmin_email', 'mosyle_access_token', 'mosyle_email', 'mosyle_password',
  'snipeit_url', 'snipeit_token', 'snipeit_client_id', 'snipeit_client_secret', 'zammad_url', 'zammad_token', 'infoseciq_api_key',
];

// cfg: the settings above, by key.
function configured(cfg, env = process.env) {
  return {
    // The service account, not google_client_id/secret, which is only for signing in.
    google: !!((cfg.google_service_account_json || env.GOOGLE_SERVICE_ACCOUNT_KEY_PATH) && (cfg.google_superadmin_email || env.SUPERADMIN_EMAIL)),
    mosyle: !!((env.MOSYLE_ACCESS_TOKEN || cfg.mosyle_access_token) && cfg.mosyle_email && cfg.mosyle_password),
    snipeit: !!((env.SNIPEIT_URL || cfg.snipeit_url) && (env.SNIPEIT_TOKEN || cfg.snipeit_token
      || ((env.SNIPEIT_CLIENT_ID || cfg.snipeit_client_id) && (env.SNIPEIT_CLIENT_SECRET || cfg.snipeit_client_secret)))),
    zammad: !!(cfg.zammad_url && cfg.zammad_token),
    infoseciq: !!cfg.infoseciq_api_key,
  };
}

module.exports = { KEYS, configured };
