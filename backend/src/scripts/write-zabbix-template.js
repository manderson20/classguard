// Writes the Zabbix system template to infrastructure/zabbix/templates.
// Run `npm run zabbix-template` after changing what ClassGuard reports.
process.env.JWT_SECRET ||= 'not-used';
process.env.DATABASE_URL ||= 'postgresql://nobody@127.0.0.1:1/none';
process.env.DB_WATCHDOG = 'off';

const fs   = require('fs');
const path = require('path');
const { templateYaml } = require('../services/zabbixSystemTemplate');

const file = path.join(__dirname, '../../../infrastructure/zabbix/templates/classguard_system_by_http.yaml');
fs.writeFileSync(file, templateYaml());
console.log(`wrote ${path.relative(process.cwd(), file)}`);
process.exit(0);
