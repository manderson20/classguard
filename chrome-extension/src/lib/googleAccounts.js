// Limits which Google accounts work on Google's own sites, per policy.
//
// Google reads this header on requests to *.google.com and refuses accounts
// from any domain that isn't listed, personal Gmail included:
// https://knowledge.workspace.google.com/admin/security/block-access-to-consumer-accounts
// Requests with no account (Search, for one) aren't affected.

import { SEARCH_RULE_PRIORITY } from './googleSearch.js';

// Google's own sign-in for software, not something a person can sign in as.
// Chrome's managed version of this setting always includes it too.
const SERVICE_ACCOUNTS = 'gserviceaccounts.com';

export function buildAccountRules(policy) {
  const domains = policy?.googleAccountDomains;
  if (!Array.isArray(domains) || domains.length === 0) return [];
  return [{
    id:       3010,
    // Chrome drops a header change when a higher-priority allow rule matches,
    // so this stays above every one of them, override codes included.
    priority: SEARCH_RULE_PRIORITY,
    action: {
      type: 'modifyHeaders',
      requestHeaders: [{
        header:    'X-GoogApps-Allowed-Domains',
        operation: 'set',
        value:     [...domains, SERVICE_ACCOUNTS].join(','),
      }],
    },
    condition: {
      requestDomains: ['google.com'],
      // Everything, including the types rules.js leaves out. Naming the full
      // list matters: without it Chrome skips main_frame.
      resourceTypes: Object.values(chrome.declarativeNetRequest.ResourceType),
    },
  }];
}
