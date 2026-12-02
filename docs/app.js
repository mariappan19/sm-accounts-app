/* SM Accounts – team app for Office_Accounts_Master_2026. */
(function () {
  'use strict';

  const KEY_URL = 'sm.apiUrl';
  const KEY_TOKEN = 'sm.token';
  const KEY_USER = 'sm.lastUser';
  const KEY_SEEN = 'sm.seen.';
  const KEY_VENDORS = 'sm.vendors';

  const store = {
    get(k) { try { return localStorage.getItem(k); } catch (e) { return null; } },
    set(k, v) { try { localStorage.setItem(k, v); } catch (e) { /* storage blocked */ } },
    del(k) { try { localStorage.removeItem(k); } catch (e) { /* storage blocked */ } },
  };
  store.del('sm.pin'); // single-PIN version leftovers
  store.del('sm.lists');

  const state = {
    apiUrl: store.get(KEY_URL) || '',
    token: store.get(KEY_TOKEN) || sessionGet(KEY_TOKEN) || '',
    user: null,
    lists: null,
    config: null,
    tab: null,
    seg: {},
    counts: {},
  };

  const $ = (s, root) => (root || document).querySelector(s);
  const $$ = (s, root) => Array.from((root || document).querySelectorAll(s));
  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const parse = (s) => { try { return s ? JSON.parse(s) : null; } catch (e) { return null; } };
  function sessionGet(k) { try { return sessionStorage.getItem(k); } catch (e) { return null; } }
  function sessionSet(k, v) { try { if (v) sessionStorage.setItem(k, v); else sessionStorage.removeItem(k); } catch (e) { /* ignore */ } }

  function inr(n) {
    n = Number(n) || 0;
    return (n < 0 ? '-' : '') + '₹' + Math.abs(n).toLocaleString('en-IN', { minimumFractionDigits: 0, maximumFractionDigits: 2 });
  }
  function today() {
    const d = new Date();
    return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
  }

  // ================================================================ API

  async function api(action, payload) {
    if (!state.apiUrl) throw new Error('Backend URL is not set.');
    let res;
    try {
      res = await fetch(state.apiUrl, {
        method: 'POST',
        headers: { 'Content-Type': 'text/plain;charset=utf-8' },
        body: JSON.stringify(Object.assign({ action: action, token: state.token }, payload || {})),
        redirect: 'follow',
      });
    } catch (e) {
      if (navigator.onLine === false) throw new Error('No internet connection. Nothing was saved. Try again when you are online.');
      throw new Error('Could not reach the backend. Nothing was saved. In Apps Script, check Deploy → Manage deployments: "Who has access" must be "Anyone", and the URL must end in /exec.');
    }
    let data;
    try { data = await res.json(); } catch (e) {
      throw new Error('The backend did not reply correctly. Check the web app URL and that it is deployed for "Anyone".');
    }
    if (!data.ok) {
      if (data.code === 'AUTH') { signOut('Your session ended. Please sign in again.'); }
      if (data.error === 'Wrong PIN.' || data.error === 'APP_PIN is not set in Script properties.') {
        throw new Error('The backend is still the old single-PIN version. Ask your admin to paste the new Code.gs, run setupTeamApp and deploy a new version.');
      }
      throw new Error(data.error || 'Request failed.');
    }
    return data;
  }

  // ================================================================ screens

  function show(id) {
    ['#screen-setup', '#screen-login', '#app'].forEach((s) => { $(s).hidden = s !== id; });
  }

  function busy(on, text) {
    $('#busy').hidden = !on;
    $('#busy-text').textContent = text || 'Working…';
  }

  let toastTimer;
  function toast(msg, ms) {
    const t = $('#toast');
    t.textContent = msg;
    t.hidden = false;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => { t.hidden = true; }, ms || 4000);
  }

  function openSheet(html) {
    $('#sheet').innerHTML = html;
    $('#sheet').hidden = false;
    $('#sheet-backdrop').hidden = false;
  }
  function closeSheet() {
    $('#sheet').hidden = true;
    $('#sheet-backdrop').hidden = true;
  }

  async function start() {
    const params = new URLSearchParams(location.search);
    const fromLink = params.get('api');
    if (fromLink && /^https:\/\/script\.google\.com\/macros\/s\/[\w-]+\/exec$/.test(fromLink)) {
      state.apiUrl = fromLink;
      store.set(KEY_URL, fromLink);
    }
    if (params.get('user')) $('#login-id').value = params.get('user');
    if (fromLink || params.get('user')) history.replaceState(null, '', location.pathname);

    if (!state.apiUrl) return show('#screen-setup');
    if (!state.token) return showLogin();
    try {
      busy(true, 'Loading…');
      await loadMe();
      enterApp();
    } catch (e) {
      showLogin(e.message);
    } finally {
      busy(false);
    }
  }

  function showLogin(msg) {
    show('#screen-login');
    if (!$('#login-id').value) $('#login-id').value = store.get(KEY_USER) || '';
    $('#login-pin').value = '';
    $('#login-error').textContent = msg || '';
  }

  async function loadMe() {
    const d = await api('me');
    state.user = d.user;
    state.lists = d.lists;
    state.config = d.config;
  }

  function signOut(msg) {
    state.token = '';
    state.user = null;
    store.del(KEY_TOKEN);
    sessionSet(KEY_TOKEN, '');
    closeSheet();
    showLogin(msg);
  }

  function enterApp() {
    show('#app');
    const u = state.user;
    $('#avatar').textContent = (u.name || '?').trim().charAt(0).toUpperCase();
    $('#top-sub').textContent = u.name + ' · ' + u.role + ' · ' + u.dept;
    state.tab = tabsFor(u)[0][0];
    renderTabbar();
    go(state.tab);
    refreshCounts();
  }

  // ================================================================ tabs

  const ICONS = {
    home: '<path d="M3 10.5 12 3l9 7.5V21H3z"/><path d="M9 21v-6h6v6"/>',
    plus: '<circle cx="12" cy="12" r="9"/><path d="M12 8v8M8 12h8"/>',
    list: '<path d="M8 6h13M8 12h13M8 18h13M3 6h.01M3 12h.01M3 18h.01"/>',
    check: '<path d="M9 12l2 2 4-4"/><rect x="3" y="3" width="18" height="18" rx="4"/>',
    team: '<circle cx="9" cy="8" r="3.5"/><path d="M2.5 20a6.5 6.5 0 0 1 13 0"/><path d="M16 4.5a3.5 3.5 0 0 1 0 7M21.5 20a6.5 6.5 0 0 0-4-6"/>',
    chart: '<path d="M4 20V10M10 20V4M16 20v-7M22 20H2"/>',
    clock: '<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>',
    users: '<circle cx="12" cy="8" r="4"/><path d="M4 21a8 8 0 0 1 16 0"/>',
  };
  function tabsFor(u) {
    if (u.role === 'Staff') return [['home', 'Home', 'home'], ['new', 'New claim', 'plus'], ['mine', 'My claims', 'list']];
    if (u.role === 'Team Lead') return [['approvals', 'Approvals', 'check'], ['team', 'Team', 'team'], ['new', 'New claim', 'plus'], ['mine', 'My claims', 'list']];
    if (u.role === 'Manager') return [['approvals', 'Approvals', 'check'], ['company', 'Company', 'chart'], ['new', 'Add', 'plus'], ['mine', 'My claims', 'list'], ['activity', 'Activity', 'clock']];
    return [['approvals', 'Approvals', 'check'], ['company', 'Company', 'chart'], ['people', 'People', 'users'], ['new', 'Add', 'plus'], ['activity', 'Activity', 'clock']];
  }
  const TITLES = { home: 'Home', new: 'New claim', mine: 'My claims', approvals: 'Approvals', team: 'Team', company: 'Company', people: 'People', activity: 'Activity' };

  function renderTabbar() {
    const tabs = tabsFor(state.user);
    const bar = $('#tabbar');
    bar.style.setProperty('--tabs', tabs.length);
    bar.innerHTML = tabs.map(([id, label, icon]) => {
      const n = id === 'approvals' ? (state.counts.queue || 0) + (state.counts.reimburse || 0) : 0;
      return '<button type="button" data-goto="' + id + '"' + (id === state.tab ? ' class="active" aria-current="page"' : '') + '>' +
        '<span><svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' + ICONS[icon] + '</svg></span>' +
        esc(label) + (n ? '<span class="dot">' + n + '</span>' : '') + '</button>';
    }).join('');
  }

  async function refreshCounts() {
    try {
      const h = await api('home');
      state.counts = { queue: h.queue || 0, reimburse: h.reimburse || 0 };
      renderTabbar();
      const n = await api('notifications');
      const seen = store.get(KEY_SEEN + state.user.id) || '';
      const unread = n.items.filter((x) => x.at > seen).length;
      $('#bell-count').hidden = !unread;
      $('#bell-count').textContent = unread > 9 ? '9+' : unread;
    } catch (e) { /* counts are a convenience */ }
  }

  async function go(tab) {
    state.tab = tab;
    renderTabbar();
    $('#title').textContent = TITLES[tab];
    const main = $('#main');
    main.innerHTML = '<p class="empty">Loading…</p>';
    window.scrollTo(0, 0);
    try {
      const html = await VIEWS[tab]();
      if (state.tab !== tab) return;
      main.innerHTML = html;
      if (AFTER[tab]) AFTER[tab]();
    } catch (e) {
      if (state.tab === tab) main.innerHTML = '<p class="error">' + esc(e.message) + '</p>';
    }
  }

  // ================================================================ claim card

  function statusPill(c) {
    const map = {
      'With Team Lead': ['wait', 'With Team Lead'],
      'With Manager': ['wait', 'With Manager'],
      'Approved': c.own ? ['info', 'Approved · to reimburse'] : ['ok', 'Approved · posted'],
      'Reimbursed': ['ok', 'Reimbursed'],
      'Rejected': ['bad', 'Rejected'],
      'Needs Changes': ['bad', 'Needs changes'],
    };
    const [cls, label] = map[c.status] || ['info', c.status];
    return '<span class="pill ' + cls + '">' + esc(label) + '</span>';
  }

  function claimCard(c) {
    const me = state.user;
    const people = [];
    if (c.lead) people.push('Team Lead: ' + c.lead);
    if (c.manager) people.push('Manager: ' + c.manager);
    if (c.reimbursedBy) people.push('Reimbursed by ' + c.reimbursedBy);
    let actions = '';
    if (c.canApprove) {
      actions += '<div class="actions">' +
        '<button type="button" class="good" data-claim="approve" data-id="' + c.id + '">' + (c.needsManager ? 'Approve & send to Manager' : 'Approve') + '</button>' +
        '<button type="button" class="secondary" data-claim="sendBack" data-id="' + c.id + '">Send back</button>' +
        '<button type="button" class="danger" data-claim="reject" data-id="' + c.id + '">Reject</button></div>' +
        '<div class="inline-form" data-reason="' + c.id + '" hidden><label>Reason (shown to ' + esc(c.name) + ')<input id="reason-' + c.id + '" maxlength="200"></label>' +
        '<div class="actions"><button type="button" class="primary" data-claim="confirm" data-id="' + c.id + '">Confirm</button>' +
        '<button type="button" class="secondary" data-claim="cancel" data-id="' + c.id + '">Cancel</button></div></div>';
    }
    if (c.canReimburse) {
      actions += '<div class="inline-form"><label>Paid back by<select id="method-' + c.id + '">' +
        state.config.reimburseMethods.map((m) => '<option>' + esc(m) + '</option>').join('') + '</select></label>' +
        '<div class="actions"><button type="button" class="primary" data-claim="reimburse" data-id="' + c.id + '">Mark reimbursed · ' + inr(c.amount) + '</button></div></div>';
    }
    if (c.canResubmit) {
      actions += '<div class="inline-form" data-resubmit="' + c.id + '">' +
        '<div class="row2"><label>Amount (₹)<input id="rs-amount-' + c.id + '" type="number" inputmode="decimal" step="0.01" value="' + c.amount + '"></label>' +
        '<label>Receipt<input id="rs-receipt-' + c.id + '" type="file" accept="image/*,application/pdf"></label></div>' +
        '<label>What did you change?<input id="rs-note-' + c.id + '" maxlength="200" placeholder="For example: Bill photo added"></label>' +
        '<div class="actions"><button type="button" class="primary" data-claim="resubmit" data-id="' + c.id + '">Send again</button></div></div>';
    }
    return '<article class="claim" id="claim-' + c.id + '">' +
      '<div class="claim-top"><span class="claim-desc">' + esc(c.description) + '</span><span class="claim-amt">' + inr(c.amount) + '</span></div>' +
      '<div class="claim-meta">' + esc(c.id) + ' · ' + esc(c.date) + (c.userId !== me.id ? ' · ' + esc(c.name) + ' (' + esc(c.dept) + ')' : '') + ' · ' + esc(c.category) + '</div>' +
      '<div class="claim-meta">' + esc(c.vendor) + ' · ' + esc(c.paidWith) + (c.gstRate ? ' · GST ' + Math.round(c.gstRate * 100) + '%' : '') +
        (c.hasReceipt ? ' · <a href="' + esc(c.receiptUrl) + '" target="_blank" rel="noopener">Receipt</a>' : ' · No receipt') + (c.txnId ? ' · ' + esc(c.txnId) : '') + '</div>' +
      '<div>' + statusPill(c) + '</div>' +
      (c.note ? '<div class="claim-note">' + esc(c.note) + '</div>' : '') +
      (people.length ? '<div class="claim-meta">' + esc(people.join(' · ')) + '</div>' : '') +
      actions +
      '<details data-history="' + c.id + '"><summary>History</summary><ul class="history"><li>Loading…</li></ul></details></article>';
  }

  function claimList(items, emptyText) {
    return items.length ? '<div class="stack">' + items.map(claimCard).join('') + '</div>' : '<p class="empty">' + esc(emptyText) + '</p>';
  }

  function bars(obj) {
    const rows = Object.entries(obj || {}).sort((a, b) => b[1] - a[1]);
    if (!rows.length) return '<p class="empty">Nothing approved yet this month.</p>';
    const max = rows[0][1] || 1;
    return '<div class="bars">' + rows.map(([k, v]) => '<div class="bar-row"><span class="lbl" title="' + esc(k) + '">' + esc(k) + '</span>' +
      '<div class="bar-track"><div class="bar-fill" style="width:' + Math.max(3, Math.round(v / max * 100)) + '%"></div></div><span class="num">' + inr(v) + '</span></div>').join('') + '</div>';
  }

  function segmented(name, options) {
    const cur = state.seg[name] || options[0][0];
    return '<div class="segmented" role="tablist">' + options.map(([id, label]) =>
      '<button type="button" class="seg' + (id === cur ? ' active' : '') + '" data-seg="' + name + '" data-value="' + id + '">' + label + '</button>').join('') + '</div>';
  }

  function monthLabel(m) {
    const [y, mo] = String(m).split('-').map(Number);
    return y ? new Date(y, mo - 1, 1).toLocaleDateString('en-IN', { month: 'long', year: 'numeric' }) : '';
  }

  // ================================================================ views

  const VIEWS = {
    async home() {
      const [h, mine] = await Promise.all([api('home'), api('claims', { scope: 'mine', limit: 30 })]);
      const fix = mine.items.filter((c) => c.status === 'Needs Changes');
      return '<div class="summary-grid">' +
        '<div class="stat big wide"><div class="k">Owed to you (approved, not yet paid)</div><div class="v">' + inr(h.owed) + '</div></div>' +
        '<div class="stat"><div class="k">Waiting for approval</div><div class="v">' + inr(h.waiting) + '</div></div>' +
        '<div class="stat"><div class="k">Reimbursed so far</div><div class="v">' + inr(h.reimbursed) + '</div></div></div>' +
        (fix.length ? '<p class="section-label">Needs your attention</p>' + claimList(fix) : '') +
        '<button type="button" class="primary wide" data-goto="new">+ New claim</button>' +
        '<p class="section-label">Latest</p>' + claimList(mine.items.filter((c) => c.status !== 'Needs Changes').slice(0, 3), 'No claims yet. Tap New claim to add your first one.');
    },

    async mine() {
      const d = await api('claims', { scope: 'mine', limit: 100 });
      return claimList(d.items, 'No claims yet.');
    },

    async approvals() {
      const mgr = state.user.role === 'Manager' || state.user.role === 'Admin';
      const opts = [['queue', 'To approve' + (state.counts.queue ? ' <span class="n">' + state.counts.queue + '</span>' : '')]];
      if (mgr) opts.push(['reimburse', 'To pay back' + (state.counts.reimburse ? ' <span class="n">' + state.counts.reimburse + '</span>' : '')], ['withLeads', 'With leads']);
      const seg = state.seg.approvals || 'queue';
      const d = await api('claims', { scope: seg, limit: 100 });
      const empty = { queue: 'Nothing waiting for you.', reimburse: 'Everyone has been paid back.', withLeads: 'No claims waiting with team leads.' }[seg];
      return segmented('approvals', opts) + claimList(d.items, empty);
    },

    async team() {
      const [t, list] = await Promise.all([api('team'), api('claims', { scope: 'all', limit: 60 })]);
      return '<div class="summary-grid">' +
        '<div class="stat big wide"><div class="k">' + esc(t.dept) + ' · approved in ' + esc(monthLabel(t.month)) + '</div><div class="v">' + inr(t.approvedTotal) + '</div></div>' +
        '<div class="stat wide"><div class="k">Claims waiting for approval</div><div class="v">' + t.waiting + '</div></div></div>' +
        '<div class="card"><h2>By person</h2>' + bars(t.byPerson) + '</div>' +
        '<div class="card"><h2>By category</h2>' + bars(t.byCategory) + '</div>' +
        '<p class="section-label">Recent team claims</p>' + claimList(list.items, 'No claims yet.');
    },

    async company() {
      const d = await api('company');
      const big = ['Bank / Cash Balance', 'Net Cash Position'];
      const cards = d.summary.filter((s) => s.label !== 'Last Updated').map((s) =>
        '<div class="stat' + (big.indexOf(s.label) !== -1 ? ' big wide' : '') + '"><div class="k">' + esc(s.label) + '</div><div class="v' + (/^-/.test(s.value) ? ' neg' : '') + '">' + esc(s.value) + '</div></div>').join('');
      return '<div class="summary-grid">' + cards + '</div>' +
        '<p class="section-label">Claims</p><div class="summary-grid">' +
        '<div class="stat"><div class="k">Waiting approval · ' + d.waitingCount + '</div><div class="v">' + inr(d.waitingValue) + '</div></div>' +
        '<div class="stat"><div class="k">Owed to staff · ' + d.oweCount + '</div><div class="v">' + inr(d.oweValue) + '</div></div></div>' +
        '<div class="card"><h2>Approved claims by department · ' + esc(monthLabel(d.month)) + '</h2>' + bars(d.byDept) + '</div>' +
        '<p class="muted small">' + d.users + ' active people use the app.</p>';
    },

    async new() {
      const mgr = state.user.role === 'Manager' || state.user.role === 'Admin';
      const seg = mgr ? (state.seg.add || 'claim') : 'claim';
      const head = mgr ? segmented('add', [['claim', 'Expense claim'], ['company', 'Company entry']]) : '';
      return head + (seg === 'claim' ? claimForm() : companyForm());
    },

    async people() {
      const d = await api('users');
      const byDept = {};
      d.items.forEach((x) => { (byDept[x.dept] = byDept[x.dept] || []).push(x); });
      return '<div class="card"><h2>Team lead approval limit</h2>' +
        '<form id="limit-form" class="row2"><label>Up to (₹)<input id="limit" type="number" min="0" step="500" value="' + esc(state.config.leadLimit) + '"></label>' +
        '<button type="submit" class="primary" style="align-self:end;margin-bottom:12px">Save</button></form>' +
        '<p class="muted small">Claims above this go to a Manager after the team lead approves.</p></div>' +
        '<button type="button" class="primary wide" data-person="new">+ Add person</button>' +
        Object.keys(byDept).sort().map((dept) => '<div class="card"><h2>' + esc(dept) + ' · ' + byDept[dept].filter((x) => x.active).length + '</h2>' +
          byDept[dept].sort((a, b) => (a.role + a.name).localeCompare(b.role + b.name)).map((x) =>
            '<div class="person' + (x.active ? '' : ' inactive') + '"><div class="who"><b>' + esc(x.name) + '</b><span>' + esc(x.id) + ' · ' + esc(x.role) + (x.active ? '' : ' · inactive') + '</span></div>' +
            '<div class="actions"><button type="button" class="secondary btn-sm" data-person="' + esc(x.id) + '">Edit</button>' +
            '<button type="button" class="secondary btn-sm" data-invite="' + esc(x.id) + '">Invite</button></div></div>').join('') + '</div>').join('');
    },

    async activity() {
      const d = await api('activity');
      if (!d.items.length) return '<p class="empty">No activity yet.</p>';
      return '<div class="card"><ul class="history" style="border:0;padding:0;gap:10px">' + d.items.map((a) =>
        '<li><b>' + esc(a.name) + '</b> ' + esc(a.action) + (a.claimId ? ' · ' + esc(a.claimId) : '') + (a.details ? ': ' + esc(a.details) : '') + '<br><span>' + esc(a.at) + '</span></li>').join('') + '</ul></div>';
    },
  };

  const AFTER = {
    new() {
      const f = $('#claim-form') || $('#company-form');
      if (!f) return;
      fillSelects(f);
      if (f.getAttribute('id') === 'claim-form') { updateRoute(); f.amount.addEventListener('input', updateRoute); }
      else { companyDefaults(f); }
      renderVendors();
    },
  };

  // ================================================================ forms

  function options(list, selected, placeholder) {
    return (placeholder ? '<option value="">' + esc(placeholder) + '</option>' : '') +
      (list || []).map((v) => '<option' + (v === selected ? ' selected' : '') + '>' + esc(v) + '</option>').join('');
  }

  function claimForm() {
    const l = state.lists;
    return '<form id="claim-form" class="form" novalidate>' +
      '<label>What was it for?<input name="description" required maxlength="300" placeholder="For example: Cab to client office"></label>' +
      '<div class="row2"><label>Amount paid (₹)<input name="amount" type="number" inputmode="decimal" step="0.01" min="0.01" required></label>' +
      '<label>Date<input name="date" type="date" required value="' + today() + '"></label></div>' +
      '<label>Category<select name="category" required>' + options(l.category, '', 'Choose…') + '</select></label>' +
      '<label>Shop / vendor<input name="vendor" list="vendor-list" required maxlength="200" autocomplete="off"></label>' +
      '<datalist id="vendor-list"></datalist>' +
      '<div class="row2"><label>How was it paid?<select name="paidWith">' + options(state.config.paidWith, state.config.paidWith[0]) + '</select></label>' +
      '<label>GST included<select name="gstRate">' + options(l.gstRate, '0%') + '</select></label></div>' +
      '<label>Bill / invoice no. (optional)<input name="invoice" maxlength="100"></label>' +
      '<label class="file">Receipt photo or PDF<input name="receipt" type="file" accept="image/*,application/pdf" capture="environment"></label>' +
      '<img id="receipt-preview" alt="Receipt preview" hidden>' +
      '<p class="route" id="route"></p>' +
      '<p class="error" id="form-error" role="alert"></p>' +
      '<button type="submit" class="primary wide">Submit claim</button></form>';
  }

  function updateRoute() {
    const f = $('#claim-form');
    if (!f) return;
    const amt = Number(f.amount.value) || 0;
    const u = state.user;
    const limit = state.config.leadLimit;
    let text;
    if (u.role === 'Staff') text = amt > limit ? 'Goes to your team lead, then to a Manager because it is above ' + inr(limit) + '.' : 'Goes to your team lead for approval.';
    else if (u.role === 'Team Lead') text = 'Your own claims go to a Manager for approval.';
    else text = 'Your own claims are approved by another Manager or the Admin.';
    $('#route').textContent = text;
  }

  function companyForm() {
    return '<p class="muted small">Adds a row straight to Transactions, for company income, card payments and bills that are not a staff claim.</p>' +
      '<form id="company-form" class="form" novalidate>' +
      '<div class="row2"><label>Date<input name="date" type="date" required value="' + today() + '"></label>' +
      '<label>Type<select name="type" data-list="type" required></select></label></div>' +
      '<label>Category<select name="category" data-list="category" required></select></label>' +
      '<label>Department<select name="department" data-list="department"></select></label>' +
      '<label>Vendor / Client<input name="vendor" list="vendor-list" required maxlength="200" autocomplete="off"></label>' +
      '<datalist id="vendor-list"></datalist>' +
      '<label>Description<input name="description" required maxlength="300"></label>' +
      '<div class="row2"><label>Base Amount (₹)<input name="amount" type="number" inputmode="decimal" step="0.01" required></label>' +
      '<label>GST %<select name="gstRate" data-list="gstRate"></select></label></div>' +
      '<div class="row2"><label>Payment Mode<select name="paymentMode" data-list="paymentMode" required></select></label>' +
      '<label>Status<select name="status" data-list="status" required></select></label></div>' +
      '<label>Invoice / Ref No.<input name="invoice" maxlength="100"></label>' +
      '<div class="row2"><label>GST Invoice?<select name="gstInvoice" data-list="gstInvoice"></select></label>' +
      '<label>Paid By / Payer<select name="paidBy" data-list="paidBy"></select></label></div>' +
      '<label>Notes<textarea name="notes" rows="2" maxlength="500"></textarea></label>' +
      '<label class="file">Receipt photo or PDF<input name="receipt" type="file" accept="image/*,application/pdf" capture="environment"></label>' +
      '<img id="receipt-preview" alt="Receipt preview" hidden>' +
      '<p class="error" id="form-error" role="alert"></p>' +
      '<button type="submit" class="primary wide">Save to Transactions</button></form>';
  }

  function fillSelects(f) {
    $$('select[data-list]', f).forEach((sel) => {
      sel.innerHTML = options(state.lists[sel.dataset.list] || [], '', sel.required ? 'Choose…' : '');
    });
  }

  function companyDefaults(f) {
    const set = (name, v) => { if (Array.from(f[name].options).some((o) => o.value === v)) f[name].value = v; };
    set('type', 'Expense'); set('department', 'General'); set('gstRate', '0%'); set('gstInvoice', 'Not Applicable'); set('paidBy', 'Company Account');
    const auto = () => {
      if (f.status.dataset.touched) return;
      const s = f.type.value === 'Income' ? 'Received' : f.paymentMode.value === 'Credit Card' ? 'Pending' : f.paymentMode.value ? 'Paid' : '';
      if (s) set('status', s);
    };
    f.type.addEventListener('change', auto);
    f.paymentMode.addEventListener('change', auto);
    f.status.addEventListener('change', () => { f.status.dataset.touched = '1'; });
  }

  function rememberVendor(v) {
    const list = parse(store.get(KEY_VENDORS)) || [];
    store.set(KEY_VENDORS, JSON.stringify([v].concat(list.filter((x) => x !== v)).slice(0, 40)));
  }
  function renderVendors() {
    const dl = $('#vendor-list');
    if (!dl) return;
    dl.innerHTML = (parse(store.get(KEY_VENDORS)) || []).map((v) => '<option value="' + esc(v) + '">').join('');
  }

  // ---- receipts

  async function readReceipt(file) {
    if (!file) return null;
    if (file.type === 'application/pdf') {
      if (file.size > 8 * 1024 * 1024) throw new Error('PDF is larger than 8 MB.');
      return { mimeType: 'application/pdf', data: await toBase64(file) };
    }
    if (!/^image\//.test(file.type)) throw new Error('Choose a photo or a PDF.');
    const blob = await shrinkImage(file, 1600, 0.75);
    return { mimeType: 'image/jpeg', data: await toBase64(blob), preview: blob };
  }
  function toBase64(blob) {
    return new Promise((resolve, reject) => {
      const r = new FileReader();
      r.onload = () => resolve(String(r.result).split(',')[1]);
      r.onerror = () => reject(new Error('Could not read the file.'));
      r.readAsDataURL(blob);
    });
  }
  function shrinkImage(file, maxSide, quality) {
    return new Promise((resolve, reject) => {
      const url = URL.createObjectURL(file);
      const img = new Image();
      img.onload = () => {
        const scale = Math.min(1, maxSide / Math.max(img.width, img.height));
        const c = document.createElement('canvas');
        c.width = Math.round(img.width * scale);
        c.height = Math.round(img.height * scale);
        const ctx = c.getContext('2d');
        ctx.fillStyle = '#fff';
        ctx.fillRect(0, 0, c.width, c.height);
        ctx.drawImage(img, 0, 0, c.width, c.height);
        URL.revokeObjectURL(url);
        c.toBlob((b) => (b ? resolve(b) : reject(new Error('Could not process the photo.'))), 'image/jpeg', quality);
      };
      img.onerror = () => { URL.revokeObjectURL(url); reject(new Error('Could not open the photo.')); };
      img.src = url;
    });
  }

  let pendingReceipt = null;
  document.addEventListener('change', async (e) => {
    if (e.target.name !== 'receipt' || !e.target.closest('#claim-form, #company-form')) return;
    pendingReceipt = null;
    const img = $('#receipt-preview');
    img.hidden = true;
    try {
      busy(true, 'Preparing receipt…');
      pendingReceipt = await readReceipt(e.target.files && e.target.files[0]);
      if (pendingReceipt && pendingReceipt.preview) { img.src = URL.createObjectURL(pendingReceipt.preview); img.hidden = false; }
    } catch (err) {
      e.target.value = '';
      $('#form-error').textContent = err.message;
    } finally {
      busy(false);
    }
  });

  function missingFields(f) {
    const missing = $$('[required]', f).filter((el) => !String(el.value).trim());
    if (!missing.length) return '';
    missing[0].focus();
    return 'Please fill in: ' + missing.map((el) => el.closest('label').firstChild.textContent.trim()).join(', ');
  }

  async function submitClaim(f) {
    const err = $('#form-error');
    err.textContent = missingFields(f);
    if (err.textContent) return;
    if (!(Number(f.amount.value) > 0)) { err.textContent = 'Amount must be more than 0.'; return; }
    const claim = {
      description: f.description.value, amount: Number(f.amount.value), date: f.date.value, category: f.category.value,
      vendor: f.vendor.value, paidWith: f.paidWith.value, gstRate: f.gstRate.value, invoice: f.invoice.value,
    };
    if (pendingReceipt) claim.receipt = { mimeType: pendingReceipt.mimeType, data: pendingReceipt.data };
    try {
      busy(true, pendingReceipt ? 'Uploading receipt and submitting…' : 'Submitting…');
      const { claim: c } = await api('submitClaim', { claim: claim });
      rememberVendor(claim.vendor);
      pendingReceipt = null;
      toast(c.id + ' submitted · ' + c.status + '.', 5000);
      go('mine');
      refreshCounts();
    } catch (e) {
      err.textContent = e.message;
    } finally {
      busy(false);
    }
  }

  async function submitCompany(f) {
    const err = $('#form-error');
    err.textContent = missingFields(f);
    if (err.textContent) return;
    if (Number(f.amount.value) === 0) { err.textContent = 'Base Amount cannot be 0.'; return; }
    const txn = {};
    ['date', 'type', 'department', 'category', 'vendor', 'description', 'invoice', 'amount', 'gstRate', 'paymentMode', 'status', 'notes', 'gstInvoice', 'paidBy']
      .forEach((k) => { txn[k] = f[k].value; });
    txn.amount = Number(txn.amount);
    if (pendingReceipt) txn.receipt = { mimeType: pendingReceipt.mimeType, data: pendingReceipt.data };
    try {
      busy(true, 'Saving…');
      const { result } = await api('addTransaction', { txn: txn });
      rememberVendor(txn.vendor);
      pendingReceipt = null;
      toast('Saved ' + result.id + ' · ' + result.total + (result.dueDate ? ' · card due ' + result.dueDate : '') + ' · bank ' + result.balance, 6000);
      go('new');
    } catch (e) {
      err.textContent = e.message;
    } finally {
      busy(false);
    }
  }

  // ================================================================ claim actions

  async function claimAction(btn) {
    const id = btn.dataset.id;
    const what = btn.dataset.claim;
    const reasonBox = $('[data-reason="' + id + '"]');
    if (what === 'reject' || what === 'sendBack') {
      reasonBox.hidden = false;
      reasonBox.dataset.mode = what;
      $('#reason-' + id).focus();
      return;
    }
    if (what === 'cancel') { reasonBox.hidden = true; return; }
    let payload;
    let label;
    if (what === 'approve') { payload = { claimId: id, do: 'approve' }; label = 'Approving…'; }
    if (what === 'confirm') {
      const note = $('#reason-' + id).value.trim();
      if (!note) { $('#reason-' + id).focus(); toast('Please give a reason.'); return; }
      payload = { claimId: id, do: reasonBox.dataset.mode, note: note };
      label = 'Saving…';
    }
    if (what === 'reimburse') { payload = { claimId: id, do: 'reimburse', method: $('#method-' + id).value }; label = 'Marking reimbursed…'; }
    try {
      busy(true, label || 'Saving…');
      if (what === 'resubmit') {
        const file = $('#rs-receipt-' + id).files[0];
        const receipt = await readReceipt(file);
        const r = await api('resubmit', { claimId: id, changes: { amount: Number($('#rs-amount-' + id).value) }, note: $('#rs-note-' + id).value, receipt: receipt ? { mimeType: receipt.mimeType, data: receipt.data } : null });
        toast(r.claim.id + ' sent again · ' + r.claim.status + '.');
      } else {
        const r = await api('act', payload);
        const c = r.claim;
        const msg = {
          'With Manager': c.id + ' approved and sent to a Manager.',
          'Approved': c.id + ' approved and added to Transactions as ' + c.txnId + '.',
          'Reimbursed': c.id + ' marked reimbursed. ' + c.name + ' will be notified.',
          'Rejected': c.id + ' rejected.',
          'Needs Changes': c.id + ' sent back to ' + c.name + '.',
        }[c.status];
        toast(msg || 'Saved.');
      }
      await refreshCounts();
      go(state.tab);
    } catch (e) {
      toast(e.message, 6000);
    } finally {
      busy(false);
    }
  }

  async function loadHistory(details) {
    const id = details.dataset.history;
    if (details.dataset.loaded) return;
    details.dataset.loaded = '1';
    const ul = $('ul', details);
    try {
      const d = await api('history', { claimId: id });
      ul.innerHTML = d.items.map((a) => '<li><b>' + esc(a.name) + '</b> ' + esc(a.action) + (a.details ? ': ' + esc(a.details) : '') + ' · ' + esc(a.at) + '</li>').join('') || '<li>No history.</li>';
    } catch (e) {
      ul.innerHTML = '<li>' + esc(e.message) + '</li>';
      delete details.dataset.loaded;
    }
  }

  // ================================================================ people (admin)

  function personSheet(x) {
    const isNew = !x;
    x = x || { id: '', name: '', role: 'Staff', dept: state.lists.department[0], email: '', active: true };
    openSheet('<div class="sheet-head"><h2>' + (isNew ? 'Add person' : 'Edit ' + esc(x.name)) + '</h2><button type="button" class="secondary btn-sm" data-action="close-sheet">Close</button></div>' +
      '<form id="person-form" class="form" novalidate data-new="' + (isNew ? '1' : '') + '">' +
      '<div class="row2"><label>User ID<input name="id" required maxlength="30" autocapitalize="none" spellcheck="false" value="' + esc(x.id) + '"' + (isNew ? '' : ' readonly') + '></label>' +
      '<label>Name<input name="name" required maxlength="60" value="' + esc(x.name) + '"></label></div>' +
      '<div class="row2"><label>Role<select name="role">' + options(['Staff', 'Team Lead', 'Manager', 'Admin'], x.role) + '</select></label>' +
      '<label>Department<select name="dept">' + options(state.lists.department, x.dept) + '</select></label></div>' +
      '<label>Email (for alerts, optional)<input name="email" type="email" maxlength="100" value="' + esc(x.email) + '"></label>' +
      '<label>' + (isNew ? 'Starting PIN' : 'New PIN (leave empty to keep)') + '<input name="pin" type="text" inputmode="numeric" maxlength="12" autocomplete="off"' + (isNew ? ' required' : '') + '></label>' +
      '<label class="check"><input name="active" type="checkbox"' + (x.active ? ' checked' : '') + '> Can sign in</label>' +
      '<p class="error" id="person-error" role="alert"></p>' +
      '<button type="submit" class="primary wide">' + (isNew ? 'Add person' : 'Save changes') + '</button></form>');
  }

  async function savePerson(f) {
    const el = f.elements;
    const user = { id: el.namedItem('id').value.trim().toLowerCase(), name: el.namedItem('name').value.trim(), role: f.role.value, dept: f.dept.value, email: f.email.value.trim(), pin: f.pin.value.trim(), active: f.active.checked, isNew: !!f.dataset.new };
    try {
      busy(true, 'Saving…');
      const r = await api('saveUser', { user: user });
      closeSheet();
      toast((user.isNew ? 'Added ' : 'Saved ') + r.user.name + '.' + (user.pin ? ' Share the PIN with them in person.' : ''));
      if (user.isNew) inviteSheet(r.user);
      go('people');
    } catch (e) {
      $('#person-error').textContent = e.message;
    } finally {
      busy(false);
    }
  }

  let inviteText = '';
  function inviteSheet(x) {
    const link = location.origin + location.pathname + '?api=' + encodeURIComponent(state.apiUrl) + '&user=' + encodeURIComponent(x.id);
    const text = 'Hi ' + x.name + ', please install the SM Accounts app for expense claims:\n' + link +
      '\n\nUser ID: ' + x.id + '\nPIN: I will tell you separately.\n\nAfter signing in, open the browser menu and choose "Add to Home screen".';
    openSheet('<div class="sheet-head"><h2>Invite ' + esc(x.name) + '</h2><button type="button" class="secondary btn-sm" data-action="close-sheet">Close</button></div>' +
      '<p class="muted small">Send this by WhatsApp or email. Give the PIN separately, not in the same message.</p>' +
      '<div class="copy-box" id="invite-text">' + esc(text) + '</div>' +
      '<button type="button" class="primary wide" data-action="copy-invite">Copy message</button>');
    inviteText = text;
  }

  // ================================================================ account & notifications

  function accountSheet() {
    const u = state.user;
    openSheet('<div class="sheet-head"><h2>' + esc(u.name) + '</h2><button type="button" class="secondary btn-sm" data-action="close-sheet">Close</button></div>' +
      '<p class="muted small">' + esc(u.id) + ' · ' + esc(u.role) + ' · ' + esc(u.dept) + '</p>' +
      '<form id="pin-form" class="form card" novalidate><h2>Change PIN</h2>' +
      '<div class="row2"><label>Current PIN<input name="old" type="password" inputmode="numeric" maxlength="12" required></label>' +
      '<label>New PIN<input name="new" type="password" inputmode="numeric" maxlength="12" required></label></div>' +
      '<p class="error" id="pin-error" role="alert"></p><button type="submit" class="secondary wide">Change PIN</button></form>' +
      '<div class="card"><h2>Install as an app</h2><p class="small">Android (Chrome): menu ⋮ → <b>Add to Home screen</b>. iPhone (Safari): Share → <b>Add to Home Screen</b>.</p>' +
      (deferredInstall ? '<button type="button" class="primary wide" data-action="install">Install app</button>' : '') + '</div>' +
      '<button type="button" class="danger wide" data-action="sign-out">Sign out</button>');
  }

  async function notificationsSheet() {
    openSheet('<div class="sheet-head"><h2>Notifications</h2><button type="button" class="secondary btn-sm" data-action="close-sheet">Close</button></div><p class="empty">Loading…</p>');
    try {
      const d = await api('notifications');
      const seen = store.get(KEY_SEEN + state.user.id) || '';
      $('#sheet').innerHTML = '<div class="sheet-head"><h2>Notifications</h2><button type="button" class="secondary btn-sm" data-action="close-sheet">Close</button></div>' +
        (d.items.length ? d.items.map((a) => '<div class="note' + (a.at > seen ? ' unread' : '') + '">' + esc(a.name) + ' ' + esc(a.action.toLowerCase()) + (a.claimId ? ' ' + esc(a.claimId) : '') +
          (a.details ? ': ' + esc(a.details) : '') + '<div class="when">' + esc(a.at) + '</div></div>').join('') : '<p class="empty">No notifications yet.</p>');
      if (d.items.length) store.set(KEY_SEEN + state.user.id, d.items[0].at);
      $('#bell-count').hidden = true;
    } catch (e) {
      $('#sheet').insertAdjacentHTML('beforeend', '<p class="error">' + esc(e.message) + '</p>');
    }
  }

  let deferredInstall = null;
  window.addEventListener('beforeinstallprompt', (e) => { e.preventDefault(); deferredInstall = e; });

  // ================================================================ wiring

  $('#setup-form').addEventListener('submit', (e) => {
    e.preventDefault();
    const url = $('#setup-url').value.trim();
    if (!/^https:\/\/script\.google\.com\/macros\/s\/[\w-]+\/exec$/.test(url)) {
      $('#setup-error').textContent = 'Paste the Web app URL from Apps Script. It ends with /exec.';
      return;
    }
    state.apiUrl = url;
    store.set(KEY_URL, url);
    showLogin();
  });

  $('#login-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const id = $('#login-id').value.trim().toLowerCase();
    const pin = $('#login-pin').value;
    $('#login-error').textContent = '';
    try {
      busy(true, 'Signing in…');
      const r = await api('login', { userId: id, pin: pin });
      state.token = r.token;
      store.set(KEY_USER, id);
      if ($('#login-remember').checked) store.set(KEY_TOKEN, r.token); else { store.del(KEY_TOKEN); sessionSet(KEY_TOKEN, r.token); }
      await loadMe();
      enterApp();
    } catch (err) {
      $('#login-error').textContent = err.message;
    } finally {
      busy(false);
    }
  });

  document.addEventListener('submit', (e) => {
    const f = e.target;
    const fid = f.getAttribute('id'); // f.id can be a field named "id"
    if (fid === 'claim-form') { e.preventDefault(); submitClaim(f); }
    else if (fid === 'company-form') { e.preventDefault(); submitCompany(f); }
    else if (fid === 'person-form') { e.preventDefault(); savePerson(f); }
    else if (fid === 'limit-form') {
      e.preventDefault();
      (async () => {
        try {
          busy(true, 'Saving…');
          const r = await api('setLeadLimit', { leadLimit: Number($('#limit').value) });
          state.config.leadLimit = r.leadLimit;
          toast('Team leads can now approve up to ' + inr(r.leadLimit) + '.');
        } catch (err) { toast(err.message, 6000); } finally { busy(false); }
      })();
    } else if (fid === 'pin-form') {
      e.preventDefault();
      (async () => {
        try {
          busy(true, 'Changing PIN…');
          const r = await api('changePin', { oldPin: f.old.value, newPin: f.new.value });
          state.token = r.token;
          if (store.get(KEY_TOKEN)) store.set(KEY_TOKEN, r.token); else sessionSet(KEY_TOKEN, r.token);
          closeSheet();
          toast('PIN changed. Use the new PIN next time you sign in.');
        } catch (err) { $('#pin-error').textContent = err.message; } finally { busy(false); }
      })();
    }
  });

  document.addEventListener('click', async (e) => {
    const goto = e.target.closest('[data-goto]');
    if (goto) { go(goto.dataset.goto); return; }
    const seg = e.target.closest('[data-seg]');
    if (seg) { state.seg[seg.dataset.seg] = seg.dataset.value; go(state.tab); return; }
    const cl = e.target.closest('[data-claim]');
    if (cl) { claimAction(cl); return; }
    const pe = e.target.closest('[data-person]');
    if (pe) {
      if (pe.dataset.person === 'new') { personSheet(null); return; }
      const d = await api('users').catch(() => ({ items: [] }));
      personSheet(d.items.find((x) => x.id === pe.dataset.person));
      return;
    }
    const inv = e.target.closest('[data-invite]');
    if (inv) {
      const d = await api('users').catch(() => ({ items: [] }));
      const x = d.items.find((p) => p.id === inv.dataset.invite);
      if (x) inviteSheet(x);
      return;
    }
    const act = e.target.closest('[data-action]');
    if (e.target.id === 'sheet-backdrop') { closeSheet(); return; }
    if (!act) return;
    const a = act.dataset.action;
    if (a === 'refresh') { refreshCounts(); go(state.tab); }
    else if (a === 'notifications') notificationsSheet();
    else if (a === 'account') accountSheet();
    else if (a === 'close-sheet') closeSheet();
    else if (a === 'sign-out') signOut('Signed out.');
    else if (a === 'change-url') { store.del(KEY_URL); state.apiUrl = ''; $('#setup-url').value = ''; show('#screen-setup'); }
    else if (a === 'install' && deferredInstall) { deferredInstall.prompt(); await deferredInstall.userChoice; deferredInstall = null; closeSheet(); }
    else if (a === 'copy-invite') {
      const text = inviteText;
      try { await navigator.clipboard.writeText(text); toast('Invite copied. Paste it into WhatsApp or email.'); }
      catch (err) {
        const r = document.createRange(); r.selectNodeContents($('#invite-text'));
        const s = getSelection(); s.removeAllRanges(); s.addRange(r);
        toast('Press and hold to copy the selected text.');
      }
    }
  });

  document.addEventListener('toggle', (e) => {
    if (e.target.matches && e.target.matches('details[data-history]') && e.target.open) loadHistory(e.target);
  }, true);

  document.addEventListener('visibilitychange', () => { if (!document.hidden && state.user) refreshCounts(); });

  if ('serviceWorker' in navigator) {
    window.addEventListener('load', () => navigator.serviceWorker.register('sw.js').catch(() => {}));
  }

  start();
})();
