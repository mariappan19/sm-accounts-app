// Team features of Code.gs against the fake sheet. `node test/team.test.js`
const assert = require('assert');
const { makeEnv } = require('./fake-gas');

let n = 0;
function test(name, fn) { fn(); n++; console.log('ok -', name); }

/** A fresh office: admin + manager + two departments with leads and staff. */
function office(opts) {
  const env = makeEnv(opts);
  env.ctx.setupTeamApp();
  const call = (token, action, extra) => env.post(Object.assign({ action, token }, extra || {}));
  const login = (userId, pin) => {
    const r = env.post({ action: 'login', userId, pin });
    assert.ok(r.ok, userId + ': ' + r.error);
    return r.token;
  };
  const admin = login('admin', '2468');
  const add = (id, name, role, dept, pin, email) => {
    const r = call(admin, 'saveUser', { user: { id, name, role, dept, pin, email: email || '', isNew: true } });
    assert.ok(r.ok, r.error);
  };
  add('karthik', 'Karthik', 'Manager', 'Admin & Office', '1111', 'karthik@example.com');
  add('priya', 'Priya', 'Team Lead', 'IT & Software', '2222', 'priya@example.com');
  add('arun', 'Arun', 'Staff', 'IT & Software', '3333', 'arun@example.com');
  add('meena', 'Meena', 'Staff', 'IT & Software', '4444');
  add('divya', 'Divya', 'Staff', 'Operations', '5555'); // Operations has no lead yet
  const t = { admin, karthik: login('karthik', '1111'), priya: login('priya', '2222'), arun: login('arun', '3333'), meena: login('meena', '4444'), divya: login('divya', '5555') };
  return { env, call, login, t, add };
}

const claim = (over) => Object.assign({
  date: '2026-12-01', amount: 1200, category: 'Travel & Conveyance', vendor: 'Ola', description: 'Cab to client office',
  gstRate: '0%', paidWith: 'Own money (reimburse me)',
}, over || {});

test('setup creates the tabs, an admin from APP_PIN and the ₹5,000 limit; running it again changes nothing', () => {
  const env = makeEnv();
  env.ctx.setupTeamApp();
  ['Users', 'Claims', 'Audit_Log', 'App_Config'].forEach((s) => assert.ok(env.sheets[s], s));
  assert.strictEqual(env.sheets.Users.grid[1][0], 'admin');
  assert.strictEqual(env.sheets.Users.grid[1][2], 'Admin');
  assert.notStrictEqual(env.sheets.Users.grid[1][6], '2468', 'PIN is stored hashed');
  assert.strictEqual(env.sheets.App_Config.grid[1][1], 5000);
  env.ctx.setupTeamApp();
  assert.strictEqual(env.sheets.Users.getLastRow(), 2);
});

test('login: wrong PIN refused, lockout after 5, tokens work and bad tokens are refused', () => {
  const { env, call, t } = office();
  for (let i = 0; i < 5; i++) assert.strictEqual(env.post({ action: 'login', userId: 'arun', pin: '0000' }).error, 'Wrong user ID or PIN.');
  assert.match(env.post({ action: 'login', userId: 'arun', pin: '3333' }).error, /Too many wrong PINs/);
  assert.strictEqual(call(t.arun, 'me').user.role, 'Staff');
  assert.strictEqual(call('abc.def', 'me').code, 'AUTH');
  assert.strictEqual(call(t.arun.slice(0, -2) + 'xx', 'me').code, 'AUTH');
});

test('staff cannot use manager or admin actions', () => {
  const { call, t } = office();
  assert.match(call(t.arun, 'company').error, /cannot do this/);
  assert.match(call(t.arun, 'users').error, /cannot do this/);
  assert.match(call(t.priya, 'saveUser', { user: { id: 'x1', name: 'X', role: 'Admin', dept: 'General', pin: '1234' } }).error, /cannot do this/);
  assert.match(call(t.priya, 'addTransaction', { txn: {} }).error, /cannot do this/);
});

test('small claim: staff → team lead approves → posted to Transactions as Pending (owed to staff)', () => {
  const { env, call, t } = office();
  const c = call(t.arun, 'submitClaim', { claim: claim() }).claim;
  assert.strictEqual(c.id, 'CLM-0001');
  assert.strictEqual(c.status, 'With Team Lead');
  // Only Priya's queue has it; Meena (same dept staff) cannot approve
  assert.deepStrictEqual(call(t.priya, 'claims', { scope: 'queue' }).items.map((x) => x.id), ['CLM-0001']);
  assert.strictEqual(call(t.karthik, 'claims', { scope: 'queue' }).items.length, 0, 'manager queue shows only manager items');
  assert.strictEqual(call(t.karthik, 'claims', { scope: 'withLeads' }).items.length, 1);
  assert.match(call(t.meena, 'act', { claimId: 'CLM-0001', do: 'approve' }).error, /cannot approve/);
  assert.match(call(t.arun, 'act', { claimId: 'CLM-0001', do: 'approve' }).error, /cannot approve/, 'no self-approval');

  const r = call(t.priya, 'act', { claimId: 'CLM-0001', do: 'approve' });
  assert.ok(r.ok, r.error);
  assert.strictEqual(r.claim.status, 'Approved');
  assert.strictEqual(r.claim.txnId, 'TXN-003');
  const row = env.sheets.Transactions.grid[3];
  assert.deepStrictEqual([row[3], row[4], row[5], row[9], row[13], row[14], row[20]],
    ['Expense', 'IT & Software', 'Travel & Conveyance', 1200, 'UPI(Gpay)', 'Pending', 'Personal Card (To Reimburse)']);
  assert.match(row[7], /Cab to client office \(CLM-0001, Arun\)/);
  assert.strictEqual(row[8], 'CLM-0001');
  assert.match(row[18], /approved by Priya/);
});

test('big claim: team lead approval sends it to the manager; manager approval posts it', () => {
  const { env, call, t } = office();
  call(t.arun, 'submitClaim', { claim: claim({ amount: 7500, description: 'Train tickets', paidWith: 'Company credit card' }) });
  const r1 = call(t.priya, 'act', { claimId: 'CLM-0001', do: 'approve' });
  assert.strictEqual(r1.claim.status, 'With Manager');
  assert.strictEqual(r1.claim.lead, 'Priya');
  assert.strictEqual(env.sheets.Transactions.grid[3][1], '', 'nothing posted yet');
  assert.deepStrictEqual(call(t.karthik, 'claims', { scope: 'queue' }).items.map((x) => x.id), ['CLM-0001']);
  const r2 = call(t.karthik, 'act', { claimId: 'CLM-0001', do: 'approve' });
  assert.strictEqual(r2.claim.status, 'Approved');
  assert.strictEqual(r2.claim.manager, 'Karthik');
  const row = env.sheets.Transactions.grid[3];
  assert.deepStrictEqual([row[13], row[14], row[20]], ['Credit Card', 'Pending', 'Company Account']);
  assert.strictEqual(r2.claim.canReimburse, false, 'company card spends are not reimbursed');
});

test('exactly ₹5,000 stays with the team lead', () => {
  const { call, t } = office();
  call(t.arun, 'submitClaim', { claim: claim({ amount: 5000 }) });
  assert.strictEqual(call(t.priya, 'act', { claimId: 'CLM-0001', do: 'approve' }).claim.status, 'Approved');
});

test('GST claims post base amount and rate so the sheet total matches', () => {
  const { env, call, t } = office();
  call(t.arun, 'submitClaim', { claim: claim({ amount: 1180, gstRate: '18%', paidWith: 'Company UPI' }) });
  call(t.priya, 'act', { claimId: 'CLM-0001', do: 'approve' });
  const row = env.sheets.Transactions.grid[3];
  assert.strictEqual(row[9], 1000);
  assert.strictEqual(row[10], 0.18);
  assert.strictEqual(row[19], 'Yes - GST Invoice');
  assert.deepStrictEqual([row[13], row[14]], ['UPI(Gpay)', 'Paid'], 'company UPI is already paid');
  assert.strictEqual(env.sheets.Transactions.display(3, 12), '₹1,180.00');
});

test('reimbursement: manager marks it paid and the Transactions row becomes Paid', () => {
  const { env, call, t } = office();
  call(t.arun, 'submitClaim', { claim: claim() });
  call(t.priya, 'act', { claimId: 'CLM-0001', do: 'approve' });
  assert.deepStrictEqual(call(t.karthik, 'claims', { scope: 'reimburse' }).items.map((x) => x.id), ['CLM-0001']);
  assert.match(call(t.priya, 'act', { claimId: 'CLM-0001', do: 'reimburse' }).error, /not waiting for reimbursement/, 'team lead cannot reimburse');
  const r = call(t.karthik, 'act', { claimId: 'CLM-0001', do: 'reimburse', method: 'Net Banking' });
  assert.strictEqual(r.claim.status, 'Reimbursed');
  const row = env.sheets.Transactions.grid[3];
  assert.deepStrictEqual([row[13], row[14]], ['Net Banking', 'Paid']);
  assert.match(row[18], /reimbursed 2026-12-02 by Karthik via Net Banking/);
  assert.strictEqual(env.sheets.Transactions.display(3, 16), '₹3,800.00', 'bank balance falls when reimbursed');
  assert.match(call(t.karthik, 'act', { claimId: 'CLM-0001', do: 'reimburse' }).error, /not waiting/, 'cannot pay twice');
});

test('reject and send back need a reason; staff can fix and resend', () => {
  const { call, t } = office();
  call(t.arun, 'submitClaim', { claim: claim() });
  assert.match(call(t.priya, 'act', { claimId: 'CLM-0001', do: 'sendBack' }).error, /reason/);
  assert.strictEqual(call(t.priya, 'act', { claimId: 'CLM-0001', do: 'sendBack', note: 'Add the bill' }).claim.status, 'Needs Changes');
  assert.match(call(t.meena, 'resubmit', { claimId: 'CLM-0001' }).error, /Only your own/);
  const r = call(t.arun, 'resubmit', { claimId: 'CLM-0001', changes: { amount: 1250 }, note: 'Bill added', receipt: { mimeType: 'image/jpeg', data: Buffer.from('x').toString('base64') } });
  assert.strictEqual(r.claim.status, 'With Team Lead');
  assert.strictEqual(r.claim.amount, 1250);
  assert.ok(r.claim.hasReceipt);
  assert.strictEqual(call(t.priya, 'act', { claimId: 'CLM-0001', do: 'reject', note: 'Personal travel' }).claim.status, 'Rejected');
  assert.match(call(t.arun, 'resubmit', { claimId: 'CLM-0001' }).error, /Only your own/, 'rejected claims are final');
});

test('department with no team lead routes straight to the manager; leads\' own claims go to the manager', () => {
  const { call, t } = office();
  assert.strictEqual(call(t.divya, 'submitClaim', { claim: claim() }).claim.status, 'With Manager');
  assert.strictEqual(call(t.priya, 'submitClaim', { claim: claim() }).claim.status, 'With Manager');
  assert.match(call(t.karthik, 'act', { claimId: 'CLM-0002', do: 'approve' }).ok ? 'ok' : 'x', /ok/);
  const own = call(t.karthik, 'submitClaim', { claim: claim() }).claim;
  assert.strictEqual(own.canApprove, false);
  assert.strictEqual(call(t.admin, 'act', { claimId: own.id, do: 'approve' }).claim.status, 'Approved', 'admin approves the manager');
});

test('visibility: staff see only their own; leads see their department; managers see all', () => {
  const { call, t } = office();
  call(t.arun, 'submitClaim', { claim: claim() });
  call(t.meena, 'submitClaim', { claim: claim() });
  call(t.divya, 'submitClaim', { claim: claim() });
  assert.deepStrictEqual(call(t.arun, 'claims', { scope: 'all' }).items.map((x) => x.userId), ['arun']);
  assert.deepStrictEqual(call(t.priya, 'claims', { scope: 'all' }).items.map((x) => x.userId).sort(), ['arun', 'meena']);
  assert.strictEqual(call(t.karthik, 'claims', { scope: 'all' }).items.length, 3);
  assert.match(call(t.arun, 'history', { claimId: 'CLM-0002' }).error, /not found/);
  assert.strictEqual(call(t.priya, 'history', { claimId: 'CLM-0002' }).items[0].action, 'Submitted');
});

test('notifications go to the right people; email only when switched on', () => {
  const { env, call, t } = office();
  call(t.arun, 'submitClaim', { claim: claim({ amount: 9000 }) });
  assert.match(call(t.priya, 'notifications').items[0].action, /Submitted/);
  assert.strictEqual(call(t.karthik, 'notifications').items.length, 0);
  call(t.priya, 'act', { claimId: 'CLM-0001', do: 'approve' });
  assert.match(call(t.karthik, 'notifications').items[0].details, /Sent to Manager/);
  assert.match(call(t.arun, 'notifications').items[0].name, /Priya/);
  assert.strictEqual(env.mails.length, 0);
  env.sheets.App_Config.grid[2][1] = 'Yes';
  call(t.karthik, 'act', { claimId: 'CLM-0001', do: 'approve' });
  assert.deepStrictEqual(env.mails.map((m) => m.to), ['arun@example.com']);
});

test('admin manages users: duplicate IDs, bad departments, self-lockout and deactivation', () => {
  const { call, t, login, env } = office();
  assert.match(call(t.admin, 'saveUser', { user: { id: 'arun', name: 'A2', role: 'Staff', dept: 'General', pin: '1234', isNew: true } }).error, /already taken/);
  assert.match(call(t.admin, 'saveUser', { user: { id: 'new1', name: 'N', role: 'Staff', dept: 'Sales', pin: '1234' } }).error, /not in Settings/);
  assert.match(call(t.admin, 'saveUser', { user: { id: 'admin', name: 'Admin', role: 'Staff', dept: 'General' } }).error, /own Admin access/);
  assert.match(call(t.admin, 'saveUser', { user: { id: 'n2', name: 'N', role: 'Staff', dept: 'General', pin: '12' } }).error, /4 to 12 digits/);
  call(t.admin, 'saveUser', { user: { id: 'meena', name: 'Meena', role: 'Staff', dept: 'IT & Software', active: false } });
  assert.strictEqual(call(t.meena, 'me').code, 'AUTH', 'deactivated user is signed out');
  assert.strictEqual(env.post({ action: 'login', userId: 'meena', pin: '4444' }).error, 'Wrong user ID or PIN.');
  call(t.admin, 'saveUser', { user: { id: 'arun', name: 'Arun K', role: 'Staff', dept: 'IT & Software', pin: '9999' } });
  assert.strictEqual(call(t.arun, 'me').code, 'AUTH', 'PIN reset signs the old session out');
  assert.strictEqual(call(login('arun', '9999'), 'me').user.name, 'Arun K');
});

test('change own PIN and lead limit', () => {
  const { call, t, login } = office();
  assert.match(call(t.arun, 'changePin', { oldPin: '0000', newPin: '7777' }).error, /current PIN/);
  const nt = call(t.arun, 'changePin', { oldPin: '3333', newPin: '7777' }).token;
  assert.strictEqual(call(nt, 'me').user.id, 'arun');
  assert.strictEqual(call(t.arun, 'me').code, 'AUTH');
  login('arun', '7777');
  assert.strictEqual(call(t.admin, 'setLeadLimit', { leadLimit: 10000 }).leadLimit, 10000);
  call(nt, 'submitClaim', { claim: claim({ amount: 7500 }) });
  assert.strictEqual(call(t.priya, 'act', { claimId: 'CLM-0001', do: 'approve' }).claim.status, 'Approved');
});

test('stats: home, team and company', () => {
  const { call, t } = office();
  call(t.arun, 'submitClaim', { claim: claim() });
  call(t.arun, 'submitClaim', { claim: claim({ amount: 300 }) });
  call(t.priya, 'act', { claimId: 'CLM-0001', do: 'approve' });
  const h = call(t.arun, 'home');
  assert.deepStrictEqual([h.waiting, h.owed, h.reimbursed], [300, 1200, 0]);
  const team = call(t.priya, 'team');
  assert.strictEqual(team.approvedTotal, 1200);
  assert.deepStrictEqual(team.byPerson, { Arun: 1200 });
  const co = call(t.karthik, 'company');
  assert.deepStrictEqual([co.waitingCount, co.oweCount, co.oweValue], [1, 1, 1200]);
  assert.strictEqual(co.summary[0].label, 'Bank / Cash Balance');
  assert.strictEqual(call(t.karthik, 'home').reimburse, 1);
});

test('manager direct company transaction still works and is audited', () => {
  const { env, call, t } = office();
  const r = call(t.karthik, 'addTransaction', { txn: { date: '2026-12-02', type: 'Income', category: 'Capital / Family Support', vendor: 'Director', description: 'Capital', amount: 20000, paymentMode: 'Net Banking', status: 'Received' } });
  assert.ok(r.ok, r.error);
  assert.strictEqual(r.result.id, 'TXN-003');
  assert.match(call(t.admin, 'activity').items[0].action, /company transaction/);
  assert.ok(env.sheets.Transactions.grid[3][1] instanceof Date);
});

test('text typed by people never becomes a formula', () => {
  const { env, call, t } = office();
  const r = call(t.arun, 'submitClaim', { claim: claim({ description: '=IMPORTXML("x")', vendor: '+91 Cabs' }) });
  assert.ok(r.ok, r.error);
  assert.strictEqual(env.sheets.Claims.grid[1][8], '=IMPORTXML("x")');
  assert.strictEqual(env.sheets.Claims.formulas['1,8'], undefined);
  call(t.priya, 'act', { claimId: 'CLM-0001', do: 'approve', note: '-ok' });
  assert.strictEqual(env.sheets.Transactions.formulas['3,7'], undefined);
});

console.log(`\n${n} team tests passed`);
