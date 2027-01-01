// Reading managed bookmarks, against a stand-in for Google's two APIs.
const { test, before, beforeEach, mock } = require('node:test');
const assert = require('node:assert/strict');
process.env.DB_WATCHDOG = 'off';

const googleapis = require('googleapis').google;
const link   = url => ({ link: { name: 'x', url } });
const folder = (...entries) => ({ folder: { name: 'x', entries } });
const refuse = (status, data) => Object.assign(new Error('refused'), { response: { status, data } });

const TREE = [['id:root', '/'], ['id:stu', '/Students'], ['id:hs', '/Students/HS'], ['id:emp', '/Employees']];
let set, asked, fails, findManagedBookmarks;

before(() => {
  const key = JSON.stringify({ client_id: '123', project_id: 'my-project' });
  mock.method(require('../src/db').pool, 'query', async (sql, [name]) =>
    ({ rows: name === 'google_service_account_json' ? [{ value: key }] : [] }));
  require('../src/services/google').getServiceAccountAuth = async ([scope]) => ({ scope });
  googleapis.admin = () => ({ orgunits: { list: async ({ type }) => {
    assert.equal(type, 'allIncludingParent');
    return { data: { organizationUnits: TREE.map(([orgUnitId, orgUnitPath]) => ({ orgUnitId, orgUnitPath })) } };
  } } });
  // Like Google, answers with the nearest value above, and where it was set.
  googleapis.chromepolicy = ({ auth }) => ({ customers: { policies: { resolve: async ({ customer, requestBody }) => {
    assert.equal(auth.scope, 'https://www.googleapis.com/auth/chrome.management.policy.readonly');
    assert.equal(customer, 'customers/my_customer');
    assert.equal(requestBody.policySchemaFilter, 'chrome.users.ManagedBookmarksSetting');
    if (fails) throw fails;
    const target = requestBody.policyTargetKey.targetResource;
    asked.push(target);
    const path = TREE.find(([id]) => `orgunits/${id.slice(3)}` === target)[1];
    const from = TREE.filter(([, p]) => set[p] && (path === p || p === '/' || path.startsWith(`${p}/`))).at(-1);
    return { data: from ? { resolvedPolicies: [{
      targetKey: { targetResource: target }, sourceKey: { targetResource: `orgunits/${from[0].slice(3)}` },
      value: { policySchema: requestBody.policySchemaFilter, value: { managedBookmarks: { toplevelName: 'School', bookmarks: set[from[1]] } } },
    }] } : {} };
  } } } });
  ({ findManagedBookmarks } = require('../src/services/managedBookmarks'));
});

beforeEach(() => { set = {}; asked = []; fails = null; });

test('lists websites only for the units where bookmarks were set', async () => {
  set['/'] = [link('https://www.example.org/a'), folder(link('https://example.org/b'), folder(link('http://Deep.example.net')))];
  set['/Employees'] = [];
  assert.deepEqual(await findManagedBookmarks(), [
    { ou: '/', sites: [
      { domain: 'deep.example.net', urls: ['http://Deep.example.net'] },
      { domain: 'example.org', urls: ['https://www.example.org/a', 'https://example.org/b'] },
    ] },
    { ou: '/Employees', sites: [] },
  ]);
  assert.equal(asked.length, TREE.length);
});

test('leaves out addresses that are not websites', async () => {
  set['/Students/HS'] = [link('chrome://settings'), link('http://10.0.0.5/x'), link('http://printer/'), link('nonsense'), link('https://ok.example')];
  assert.deepEqual(await findManagedBookmarks(), [{ ou: '/Students/HS', sites: [{ domain: 'ok.example', urls: ['https://ok.example'] }] }]);
});

test('no bookmarks anywhere is an empty list', async () => {
  assert.deepEqual(await findManagedBookmarks(), []);
});

test('a missing permission names the scope, the client and the API', async () => {
  fails = refuse(401, { error: 'unauthorized_client', error_description: 'Client is unauthorized' });
  await assert.rejects(findManagedBookmarks(), err => {
    assert.match(err.message, /not given ClassGuard permission/);
    assert.equal(err.setup.scope, 'https://www.googleapis.com/auth/chrome.management.policy.readonly');
    assert.equal(err.setup.clientId, '123');
    assert.equal(err.setup.api.url, 'https://console.cloud.google.com/apis/library/chromepolicy.googleapis.com?project=my-project');
    return true;
  });
});

test('an API that is off says so, and another refusal keeps what Google said', async () => {
  fails = refuse(403, { error: { message: 'off', details: [{ reason: 'SERVICE_DISABLED' }] } });
  await assert.rejects(findManagedBookmarks(), err => /Chrome Policy API is not turned on/.test(err.message) && !err.setup.scope && !!err.setup.api);
  fails = refuse(403, { error: { message: 'No access to this' } });
  await assert.rejects(findManagedBookmarks(), err => /super admin.*No access to this/.test(err.message) && !err.setup);
});
