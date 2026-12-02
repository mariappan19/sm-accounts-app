// Drives the team app on an emulated phone, with the real Code.gs answering
// through the fake sheet. `node test/e2e.test.js [screenshot-dir]`
const assert = require('assert');
const http = require('http');
const fs = require('fs');
const path = require('path');
const { chromium, devices } = require('playwright');
const { makeEnv } = require('./fake-gas');

const WEB = path.join(__dirname, '../docs');
const API = 'https://script.google.com/macros/s/AKfycbTEST123/exec';
const shots = process.argv[2];
const types = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.png': 'image/png', '.webmanifest': 'application/manifest+json' };

const server = http.createServer((req, res) => {
  const p = path.join(WEB, decodeURIComponent(req.url.split('?')[0]).replace(/\/$/, '/index.html'));
  if (!p.startsWith(WEB) || !fs.existsSync(p)) { res.writeHead(404); return res.end(); }
  res.writeHead(200, { 'Content-Type': types[path.extname(p)] || 'application/octet-stream' });
  fs.createReadStream(p).pipe(res);
});

(async () => {
  await new Promise((r) => server.listen(8765, r));
  const env = makeEnv();
  env.ctx.setupTeamApp();
  const admin = env.post({ action: 'login', userId: 'admin', pin: '2468' }).token;
  [['karthik', 'Karthik', 'Manager', 'Admin & Office', '1111'], ['priya', 'Priya', 'Team Lead', 'IT & Software', '2222'], ['arun', 'Arun', 'Staff', 'IT & Software', '3333']]
    .forEach(([id, name, role, dept, pin]) => assert.ok(env.post({ action: 'saveUser', token: admin, user: { id, name, role, dept, pin, isNew: true } }).ok));

  const browser = await chromium.launch();
  const errors = [];
  const phone = async (name) => {
    const ctx = await browser.newContext({ ...devices['Pixel 7'], deviceScaleFactor: 1 });
    const page = await ctx.newPage();
    page.on('pageerror', (e) => errors.push(name + ': ' + e.message));
    await page.route(API, async (route) => {
      await route.fulfill({ status: 200, contentType: 'application/json', headers: { 'Access-Control-Allow-Origin': '*' }, body: JSON.stringify(env.post(route.request().postData())) });
    });
    return page;
  };
  const shot = async (page, name) => { if (shots) await page.screenshot({ path: path.join(shots, name + '.png'), fullPage: false }); };
  const toast = async (page, re) => { await page.waitForFunction((src) => new RegExp(src).test(document.querySelector('#toast').textContent), re.source); };
  const has = async (page, sel, re) => { await page.waitForFunction(([s, src]) => new RegExp(src).test((document.querySelector(s) || {}).textContent || ''), [sel, re.source]); };
  const signIn = async (page, id, pin) => {
    await page.goto('http://localhost:8765/?api=' + encodeURIComponent(API) + '&user=' + id);
    await page.waitForSelector('#screen-login:not([hidden])');
    assert.strictEqual(await page.inputValue('#login-id'), id, 'invite link fills the user ID');
    await page.fill('#login-pin', pin);
    await page.click('#login-form button[type=submit]');
    await page.waitForSelector('#app:not([hidden])');
  };

  // ---- Arun (staff) submits a ₹7,500 claim with a receipt
  const arun = await phone('arun');
  await arun.goto('http://localhost:8765/?api=' + encodeURIComponent(API));
  await arun.waitForSelector('#screen-login:not([hidden])');
  await arun.fill('#login-id', 'arun');
  await arun.fill('#login-pin', '0000');
  await arun.click('#login-form button[type=submit]');
  await has(arun, '#login-error', /./);
  assert.strictEqual(await arun.textContent('#login-error'), 'Wrong user ID or PIN.');
  await arun.fill('#login-pin', '3333');
  await arun.click('#login-form button[type=submit]');
  await arun.waitForSelector('#app:not([hidden])');
  await arun.waitForSelector('.stat');
  assert.deepStrictEqual(await arun.$$eval('#tabbar button', (b) => b.map((x) => x.dataset.goto)), ['home', 'new', 'mine']);
  await shot(arun, '1-staff-home');

  await arun.click('#tabbar [data-goto=new]');
  await arun.waitForSelector('#claim-form');
  await arun.fill('#claim-form [name=description]', 'Client visit train tickets');
  await arun.fill('#claim-form [name=amount]', '7500');
  assert.match(await arun.textContent('#route'), /then to a Manager because it is above ₹5,000/);
  await arun.selectOption('#claim-form [name=category]', 'Travel & Conveyance');
  await arun.fill('#claim-form [name=vendor]', 'IRCTC');
  await arun.setInputFiles('#claim-form [name=receipt]', path.join(WEB, 'icons/icon-512.png'));
  await arun.waitForSelector('#receipt-preview:not([hidden])');
  await shot(arun, '2-staff-new-claim');
  await arun.click('#claim-form button[type=submit]');
  await toast(arun, /CLM-0001 submitted · With Team Lead/);
  await arun.waitForSelector('#claim-CLM-0001');
  assert.strictEqual(env.files.length, 1);

  // ---- Priya (team lead) approves; it goes on to the manager
  const priya = await phone('priya');
  await signIn(priya, 'priya', '2222');
  await priya.waitForSelector('#claim-CLM-0001');
  await has(priya, '#tabbar [data-goto=approvals] .dot', /^1$/);
  assert.match(await priya.textContent('#claim-CLM-0001'), /Approve & send to Manager/);
  await priya.click('.bell');
  await priya.waitForSelector('.note');
  assert.match(await priya.textContent('#sheet'), /Arun submitted CLM-0001/);
  await shot(priya, '3-lead-notifications');
  await priya.click('[data-action=close-sheet]');
  await shot(priya, '4-lead-approvals');
  await priya.click('#claim-CLM-0001 [data-claim=approve]');
  await toast(priya, /sent to a Manager/);
  await priya.waitForSelector('.empty');

  // ---- Karthik (manager) approves, then pays it back
  const karthik = await phone('karthik');
  await signIn(karthik, 'karthik', '1111');
  await karthik.waitForSelector('#claim-CLM-0001');
  await karthik.click('#claim-CLM-0001 details summary');
  await has(karthik, '#claim-CLM-0001 .history', /Priya Approved/);
  await karthik.click('#claim-CLM-0001 [data-claim=approve]');
  await toast(karthik, /added to Transactions as TXN-003/);
  await karthik.click('[data-seg=approvals][data-value=reimburse]');
  await karthik.waitForSelector('#claim-CLM-0001 [data-claim=reimburse]');
  await shot(karthik, '5-manager-pay-back');
  await karthik.click('#claim-CLM-0001 [data-claim=reimburse]');
  await toast(karthik, /marked reimbursed/);
  const row = env.sheets.Transactions.grid[3];
  assert.deepStrictEqual([row[9], row[13], row[14]], [7500, 'UPI(Gpay)', 'Paid']);
  await karthik.click('#tabbar [data-goto=company]');
  await karthik.waitForSelector('.bar-row');
  await shot(karthik, '6-manager-company');

  // ---- Arun sees it reimbursed
  await arun.click('[data-action=refresh]');
  await has(arun, '#claim-CLM-0001', /Reimbursed/);
  await shot(arun, '7-staff-reimbursed');

  // ---- Admin adds a person and gets an invite
  const adm = await phone('admin');
  await signIn(adm, 'admin', '2468');
  assert.deepStrictEqual(await adm.$$eval('#tabbar button', (b) => b.map((x) => x.dataset.goto)), ['approvals', 'company', 'people', 'new', 'activity']);
  await adm.click('#tabbar [data-goto=people]');
  await adm.waitForSelector('[data-person=new]');
  await adm.click('[data-person=new]');
  await adm.fill('#person-form [name=id]', 'meena');
  await adm.fill('#person-form [name=name]', 'Meena');
  await adm.selectOption('#person-form [name=dept]', 'IT & Software');
  await adm.fill('#person-form [name=pin]', '4444');
  await adm.click('#person-form button[type=submit]');
  await adm.waitForSelector('#invite-text');
  assert.match(await adm.textContent('#invite-text'), /\?api=.*&user=meena/);
  await shot(adm, '8-admin-invite');
  await adm.click('[data-action=close-sheet]');
  await adm.waitForSelector('#sheet', { state: 'hidden' });
  await has(adm, '#main', /Meena/);
  await shot(adm, '9-admin-people');
  await adm.click('#tabbar [data-goto=activity]');
  await has(adm, '#main', /Added user/);

  // ---- Meena signs in with the invite link
  const meena = await phone('meena');
  await signIn(meena, 'meena', '4444');
  await meena.waitForSelector('.stat');

  // ---- Sign out returns to the sign-in screen
  await adm.click('[data-action=account]');
  await adm.click('[data-action=sign-out]');
  await adm.waitForSelector('#screen-login:not([hidden])');

  assert.deepStrictEqual(errors, []);
  console.log('e2e passed');
  await browser.close();
  server.close();
})().catch((e) => { console.error(e); process.exit(1); });
