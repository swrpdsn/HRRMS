// Credence Attendance: site leads mark daily attendance for their own site.
// Access is enforced in the database (row-level security), not only on screen.
'use strict';

const SUPABASE_URL = 'https://znbwfmqfzmuglakdejlu.supabase.co';
const SUPABASE_KEY = 'sb_publishable_a3rfOjSBXQ09ar2Ma5O7sw_kGaFfZaA';
const LOGIN_DOMAIN = '@leads.credenceone.in';
const CUTOFF = '12:30';
const BACK_DAYS = 2;
const MARKS = [['P', 'Present'], ['HD', 'Half day'], ['WO', 'Week off'], ['L', 'Leave'], ['A', 'Absent']];

const sb = supabase.createClient(SUPABASE_URL, SUPABASE_KEY, { auth: { persistSession: true, autoRefreshToken: true } });

const $ = (s) => document.querySelector(s);
const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const digits = (p) => String(p || '').replace(/\D/g, '').slice(-10);
const istNow = () => new Date(new Date().toLocaleString('en-US', { timeZone: 'Asia/Kolkata' }));
const ymd = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const today = () => ymd(istNow());
const addDays = (s, n) => { const d = new Date(s + 'T12:00:00'); d.setDate(d.getDate() + n); return ymd(d); };
const fmtDate = (s) => new Date(s + 'T12:00:00').toLocaleDateString('en-IN', { weekday: 'short', day: 'numeric', month: 'short' });
const hhmm = () => { const d = istNow(); return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`; };

const me = { id: null, name: '', role: null, sites: [] };
const ui = { view: 'today', date: today(), site: '', busy: false };
let SITES = [];          // sites this user can see
let staffCache = {};     // site -> staff list
let attCache = {};       // `${date}|${site}` -> { staffId: {mark, by, at} }

const isAdmin = () => me.role === 'owner' || me.role === 'admin';
const isOwner = () => me.role === 'owner';
const minDate = () => (isAdmin() ? '2026-01-01' : addDays(today(), -BACK_DAYS));
const canMark = (d) => isAdmin() || (d >= addDays(today(), -BACK_DAYS) && d <= today());

function toast(msg) { const t = $('#toast'); t.textContent = msg; t.classList.add('on'); clearTimeout(toast.t); toast.t = setTimeout(() => t.classList.remove('on'), 2200); }
function friendly(e) {
  const m = (e && (e.message || e.error_description || e.msg)) || String(e);
  if (/Invalid login credentials/i.test(m)) return 'Wrong phone number or password.';
  if (/Failed to fetch|NetworkError|network/i.test(m)) return 'No internet. Check your connection and try again.';
  if (/row-level security|permission denied/i.test(m)) return 'You can only mark your own site, for today or the two days before.';
  return m;
}

// ---------- Sign in ----------
async function boot() {
  if (navigator.serviceWorker) navigator.serviceWorker.register('sw.js').catch(() => {});
  const { data } = await sb.auth.getSession();
  if (data.session) return loadMe(data.session.user.id);
  let needsOwner = false;
  try { const r = await sb.rpc('crm_needs_owner'); needsOwner = r.data === true; } catch (_) {}
  showLogin(needsOwner);
}

function showLogin(setup) {
  $('#app').innerHTML = `
  <div class="login">
    <img class="logo" src="icon-192.png" alt="">
    <h2 class="center">Credence Attendance</h2>
    ${setup ? '<div class="tip">First time here: set up the owner account. Only one owner can be set up.</div>' : ''}
    <form id="lf" class="card pad" autocomplete="on">
      ${setup ? '<label class="f">Your name<input name="name" required autocomplete="name"></label>' : ''}
      <label class="f">Phone number<input name="phone" type="tel" inputmode="numeric" required autocomplete="username" placeholder="10-digit mobile number"></label>
      <label class="f">Password<input name="pw" type="password" required minlength="${setup ? 8 : 1}" autocomplete="${setup ? 'new-password' : 'current-password'}"></label>
      <p class="err" id="lerr"></p>
      <button class="btn pri full" id="lbtn">${setup ? 'Set up and sign in' : 'Sign in'}</button>
    </form>
    <p class="muted center">Forgot your password? Ask Swaruup to reset it.</p>
  </div>`;
  $('#lf').onsubmit = async (ev) => {
    ev.preventDefault();
    const f = new FormData(ev.target); const phone = digits(f.get('phone')); const pw = f.get('pw');
    $('#lerr').textContent = ''; $('#lbtn').disabled = true;
    try {
      if (phone.length !== 10) throw new Error('Enter your 10-digit mobile number.');
      if (setup) {
        const r = await sb.rpc('crm_claim_owner', { p_name: String(f.get('name')).trim(), p_phone: phone, p_password: pw });
        if (r.error) throw r.error;
      }
      const { data, error } = await sb.auth.signInWithPassword({ email: phone + LOGIN_DOMAIN, password: pw });
      if (error) throw error;
      await loadMe(data.user.id);
    } catch (e) { $('#lerr').textContent = friendly(e); $('#lbtn').disabled = false; }
  };
}

async function loadMe(uid) {
  me.id = uid;
  const [m, s] = await Promise.all([
    sb.from('crm_members').select('name,role,active,must_change').eq('user_id', uid).maybeSingle(),
    sb.from('crm_member_sites').select('site_id').eq('user_id', uid),
  ]);
  if (!m.data || !m.data.active) {
    $('#app').innerHTML = `<div class="login"><div class="card pad center"><h2>No access</h2><p class="muted">This account is not active. Ask Swaruup to check it.</p><button class="btn" id="out">Sign out</button></div></div>`;
    $('#out').onclick = signOut; return;
  }
  me.name = m.data.name; me.role = m.data.role; me.sites = (s.data || []).map((x) => x.site_id);
  if (m.data.must_change && me.role !== 'owner') return showChangePw();
  const r = await sb.from('crm_sites').select('id,name,city').order('name');
  SITES = r.data || [];
  if (!isAdmin() && SITES.length) ui.site = SITES[0].id;
  render();
}

// First sign-in (or after a reset): the app stays locked until the person picks their own password.
function showChangePw() {
  $('#app').innerHTML = `
  <div class="login">
    <img class="logo" src="icon-192.png" alt="">
    <h2 class="center">Set your own password</h2>
    <div class="tip">Hi ${esc(me.name.split(' ')[0])}, the password you were given is only for the first sign-in. Choose your own to start using the app.</div>
    <form id="cf" class="card pad">
      <label class="f">New password (8 or more characters, not your phone number)<input name="pw" type="password" required minlength="8" autocomplete="new-password"></label>
      <label class="f">Type it again<input name="pw2" type="password" required minlength="8" autocomplete="new-password"></label>
      <p class="err" id="cerr"></p>
      <button class="btn pri full" id="cbtn">Save and continue</button>
    </form>
    <p class="center"><button class="btn" id="out">Sign out</button></p>
  </div>`;
  $('#out').onclick = signOut;
  $('#cf').onsubmit = async (ev) => {
    ev.preventDefault();
    const f = new FormData(ev.target); const pw = String(f.get('pw'));
    $('#cerr').textContent = '';
    if (pw !== String(f.get('pw2'))) { $('#cerr').textContent = 'The two passwords are different.'; return; }
    $('#cbtn').disabled = true;
    const r = await sb.rpc('crm_change_my_password', { p_new: pw });
    if (r.error) { $('#cerr').textContent = friendly(r.error); $('#cbtn').disabled = false; return; }
    toast('Password saved'); loadMe(me.id);
  };
}

async function signOut() { await sb.auth.signOut(); staffCache = {}; attCache = {}; location.reload(); }

// ---------- Data ----------
async function getStaff(site) {
  if (staffCache[site]) return staffCache[site];
  const r = await sb.from('crm_staff').select('id,code,name,status,designation,doj,lwd,phone').eq('site_id', site).order('name');
  if (r.error) throw r.error;
  return (staffCache[site] = r.data || []);
}
// Who should be marked on a date: Active or on notice, joined by then, not left before then.
const onRoll = (p, d) => ['Active', 'Notice', 'YTJ'].includes(p.status) && (!p.doj || p.doj <= d) && (!p.lwd || p.lwd >= d) && !(p.status === 'YTJ' && !p.doj);

async function getAtt(date, site, fresh) {
  const k = `${date}|${site}`;
  if (attCache[k] && !fresh) return attCache[k];
  const r = await sb.from('crm_attendance').select('staff_id,mark,marked_by,marked_at').eq('date', date).eq('site_id', site);
  if (r.error) throw r.error;
  const m = {}; for (const a of r.data || []) m[a.staff_id] = a;
  return (attCache[k] = m);
}

async function setMark(staffId, mark) {
  const { date, site } = ui;
  if (!canMark(date)) return toast('This day is closed for changes');
  const m = attCache[`${date}|${site}`] || {};
  const prev = m[staffId];
  try {
    if (prev && prev.mark === mark) {
      const r = await sb.from('crm_attendance').delete().eq('date', date).eq('staff_id', staffId);
      if (r.error) throw r.error;
      delete m[staffId];
    } else {
      const row = { date, staff_id: staffId, site_id: site, mark, marked_by: me.id, marked_at: new Date().toISOString() };
      const r = await sb.from('crm_attendance').upsert(row, { onConflict: 'date,staff_id' });
      if (r.error) throw r.error;
      m[staffId] = row;
    }
    attCache[`${date}|${site}`] = m;
    renderMarking(false);
  } catch (e) { toast(friendly(e)); }
}

async function markRestPresent() {
  const { date, site } = ui;
  if (!canMark(date)) return;
  const people = (await getStaff(site)).filter((p) => onRoll(p, date));
  const m = await getAtt(date, site);
  const rows = people.filter((p) => !m[p.id]).map((p) => ({ date, staff_id: p.id, site_id: site, mark: 'P', marked_by: me.id, marked_at: new Date().toISOString() }));
  if (!rows.length) return;
  const r = await sb.from('crm_attendance').upsert(rows, { onConflict: 'date,staff_id' });
  if (r.error) return toast(friendly(r.error));
  for (const x of rows) m[x.staff_id] = x;
  toast(`${rows.length} marked present`);
  renderMarking(false);
}

// ---------- Screens ----------
function shell(body) {
  const tabs = [['today', 'Today']];
  if (isAdmin()) tabs.push(['month', 'Month']);
  if (isOwner()) tabs.push(['people', 'Site leads']);
  return `
  <header><b>Credence Attendance</b><span class="sp"></span><span class="muted" style="color:#cbd5e1">${esc(me.name.split(' ')[0])}</span><button id="out">Sign out</button></header>
  ${tabs.length > 1 ? `<nav>${tabs.map(([k, l]) => `<button data-tab="${k}" aria-current="${ui.view === k}">${l}</button>`).join('')}</nav>` : ''}
  <main id="main">${body}</main>`;
}

function render() {
  if (ui.view === 'month' && isAdmin()) return renderMonth();
  if (ui.view === 'people' && isOwner()) return renderPeople();
  if (isAdmin() && !ui.site) return renderOverview();
  return renderMarking(true);
}

function wire() {
  $('#out').onclick = signOut;
  for (const b of document.querySelectorAll('[data-tab]')) b.onclick = () => { ui.view = b.dataset.tab; if (b.dataset.tab === 'today' && isAdmin()) ui.site = ''; render(); };
}

async function renderOverview() {
  $('#app').innerHTML = shell('<p class="muted">Loading…</p>'); wire();
  const date = ui.date;
  const [st, at] = await Promise.all([
    sb.from('crm_staff').select('id,site_id,status,doj,lwd'),
    sb.from('crm_attendance').select('site_id,mark').eq('date', date),
  ]);
  if (st.error || at.error) { $('#main').innerHTML = `<p class="err">${esc(friendly(st.error || at.error))}</p>`; return; }
  const per = {};
  for (const s of SITES) per[s.id] = { total: 0, marked: 0, P: 0, A: 0 };
  for (const p of st.data) if (per[p.site_id] && onRoll(p, date)) per[p.site_id].total++;
  for (const a of at.data) if (per[a.site_id]) { per[a.site_id].marked++; if (a.mark === 'P' || a.mark === 'HD') per[a.site_id].P++; if (a.mark === 'A') per[a.site_id].A++; }
  const list = SITES.filter((s) => per[s.id].total > 0);
  const tot = list.reduce((a, s) => ({ total: a.total + per[s.id].total, marked: a.marked + per[s.id].marked, P: a.P + per[s.id].P, A: a.A + per[s.id].A }), { total: 0, marked: 0, P: 0, A: 0 });
  const notIn = list.filter((s) => per[s.id].marked < per[s.id].total).length;
  const late = date === today() && hhmm() >= CUTOFF;
  $('#main').innerHTML = `
    <div class="row" style="margin-bottom:10px"><h2 style="margin:0;flex:1">${date === today() ? 'Today' : esc(fmtDate(date))}</h2>
      <input type="date" id="date" value="${date}" max="${today()}" style="width:auto"></div>
    <div class="kpis">
      <div class="kpi"><b>${tot.P}</b><span>On site</span></div>
      <div class="kpi"><b>${tot.total}</b><span>On roll</span></div>
      <div class="kpi ${tot.A ? 'alarm' : ''}"><b>${tot.A}</b><span>Absent</span></div>
      <div class="kpi ${notIn ? 'alarm' : ''}"><b>${notIn}</b><span>Sites not done${late ? ' · past 12:30' : ''}</span></div>
    </div>
    <div class="card"><table><thead><tr><th>Site</th><th class="n">Marked</th><th class="n">Present</th></tr></thead><tbody>
      ${list.map((s) => { const c = per[s.id]; const done = c.marked >= c.total; return `<tr class="click" data-site="${esc(s.id)}"><td>${esc(s.name)}</td><td class="n ${done ? 'okc' : (late ? 'hot' : '')}">${c.marked}/${c.total}</td><td class="n">${c.P}</td></tr>`; }).join('')}
    </tbody></table></div>`;
  $('#date').onchange = (e) => { ui.date = e.target.value || today(); renderOverview(); };
  for (const tr of document.querySelectorAll('[data-site]')) tr.onclick = () => { ui.site = tr.dataset.site; renderMarking(true); };
}

async function renderMarking(full) {
  if (!SITES.length) {
    $('#app').innerHTML = shell('<div class="card pad"><h2>No site yet</h2><p class="muted">Your account has no site linked. Ask Swaruup to add your site.</p></div>'); wire(); return;
  }
  if (!ui.site || !SITES.some((s) => s.id === ui.site)) ui.site = SITES[0].id;
  if (full) { $('#app').innerHTML = shell('<p class="muted">Loading…</p>'); wire(); }
  const { date, site } = ui;
  let people, m;
  try { [people, m] = await Promise.all([getStaff(site), getAtt(date, site, full)]); }
  catch (e) { $('#main').innerHTML = `<p class="err">${esc(friendly(e))}</p><button class="btn" onclick="location.reload()">Try again</button>`; return; }
  people = people.filter((p) => onRoll(p, date));
  const c = { P: 0, HD: 0, WO: 0, L: 0, A: 0 }; let none = 0;
  for (const p of people) { const k = m[p.id]?.mark; if (k) c[k]++; else none++; }
  const s = SITES.find((x) => x.id === site);
  const open = canMark(date);
  const late = date === today() && hhmm() >= CUTOFF && none > 0;
  $('#main').innerHTML = `
    ${isAdmin() ? '<button class="btn" id="back" style="margin-bottom:10px">← All sites</button>' : ''}
    ${!isAdmin() && SITES.length > 1 ? `<div class="chips">${SITES.map((x) => `<button class="chip" data-pick="${esc(x.id)}" aria-pressed="${x.id === site}">${esc(x.name)}</button>`).join('')}</div>` : ''}
    <div class="row" style="margin-bottom:10px"><h2 style="margin:0;flex:1">${esc(s.name)}</h2>
      <input type="date" id="date" value="${date}" min="${minDate()}" max="${today()}" style="width:auto"></div>
    <div class="kpis">
      <div class="kpi"><b>${c.P + c.HD}</b><span>Present</span></div>
      <div class="kpi"><b>${c.WO + c.L}</b><span>Off / leave</span></div>
      <div class="kpi ${c.A ? 'alarm' : ''}"><b>${c.A}</b><span>Absent</span></div>
      <div class="kpi ${none ? 'alarm' : ''}"><b>${none}</b><span>Not marked</span></div>
    </div>
    ${late ? '<div class="tip">It is past 12:30. Please finish today\'s attendance.</div>' : ''}
    ${open ? '' : '<div class="tip">This day is closed. Ask Swaruup or Harsh to change it.</div>'}
    <div class="card">
      ${people.length ? people.map((p) => `
        <div class="person">
          <div class="pname">${esc(p.name)} <span class="muted">${esc(p.code || '')}${p.status === 'Notice' ? ' · on notice' : ''}</span></div>
          <div class="marks">${MARKS.map(([k, l]) => `<button class="mk ${k}" title="${l}" aria-label="${l}" aria-pressed="${m[p.id]?.mark === k}" ${open ? '' : 'disabled'} data-p="${esc(p.id)}" data-m="${k}">${k}</button>`).join('')}</div>
        </div>`).join('') : '<p class="pad muted">Nobody is on the roll for this site on this date.</p>'}
    </div>
    <p class="muted">P present · HD half day · WO week off · L leave · A absent. Tap a mark again to clear it. Saved as you tap.</p>
    ${open && none ? `<div class="bar"><button class="btn gold" id="rest">Mark the other ${none} present</button></div>` : ''}`;
  if ($('#back')) $('#back').onclick = () => { ui.site = ''; renderOverview(); };
  for (const b of document.querySelectorAll('[data-pick]')) b.onclick = () => { ui.site = b.dataset.pick; renderMarking(true); };
  $('#date').onchange = (e) => { let v = e.target.value || today(); if (v < minDate() || v > today()) v = today(); ui.date = v; renderMarking(true); };
  for (const b of document.querySelectorAll('.mk')) b.onclick = () => setMark(b.dataset.p, b.dataset.m);
  if ($('#rest')) $('#rest').onclick = markRestPresent;
}

// ---------- Month report (admins) ----------
async function renderMonth() {
  $('#app').innerHTML = shell('<p class="muted">Loading…</p>'); wire();
  const month = ui.month || today().slice(0, 7);
  const site = ui.mSite || SITES[0]?.id;
  $('#main').innerHTML = `
    <h2>Month</h2>
    <div class="card pad">
      <label class="f">Site<select id="msite">${SITES.map((s) => `<option value="${esc(s.id)}" ${s.id === site ? 'selected' : ''}>${esc(s.name)}</option>`).join('')}</select></label>
      <label class="f">Month<input type="month" id="mmonth" value="${month}"></label>
      <button class="btn pri full" id="csv">Download CSV</button>
    </div>
    <div class="card" id="msum"><p class="pad muted">Loading…</p></div>`;
  $('#msite').onchange = (e) => { ui.mSite = e.target.value; renderMonth(); };
  $('#mmonth').onchange = (e) => { ui.month = e.target.value; renderMonth(); };
  const [y, mo] = month.split('-').map(Number);
  const days = new Date(y, mo, 0).getDate();
  const from = `${month}-01`, to = `${month}-${String(days).padStart(2, '0')}`;
  const [st, at] = await Promise.all([
    sb.from('crm_staff').select('id,code,name,status,doj,lwd').eq('site_id', site).order('name'),
    sb.from('crm_attendance').select('date,staff_id,mark').eq('site_id', site).gte('date', from).lte('date', to),
  ]);
  if (st.error || at.error) { $('#msum').innerHTML = `<p class="pad err">${esc(friendly(st.error || at.error))}</p>`; return; }
  const grid = {}; for (const a of at.data) (grid[a.staff_id] ||= {})[Number(a.date.slice(8))] = a.mark;
  const people = st.data.filter((p) => grid[p.id] || [...Array(days)].some((_, i) => onRoll(p, `${month}-${String(i + 1).padStart(2, '0')}`)));
  const sum = (p) => { const g = grid[p.id] || {}; let P = 0, HD = 0, A = 0, L = 0, WO = 0; for (const v of Object.values(g)) ({ P: () => P++, HD: () => HD++, A: () => A++, L: () => L++, WO: () => WO++ })[v](); return { P, HD, A, L, WO, paid: P + WO + HD / 2 }; };
  $('#msum').innerHTML = `<table><thead><tr><th>Name</th><th class="n">P</th><th class="n">HD</th><th class="n">A</th><th class="n">Paid days</th></tr></thead><tbody>
    ${people.map((p) => { const s = sum(p); return `<tr><td>${esc(p.name)}</td><td class="n">${s.P}</td><td class="n">${s.HD}</td><td class="n ${s.A ? 'hot' : ''}">${s.A}</td><td class="n">${s.paid}</td></tr>`; }).join('')}
  </tbody></table>`;
  $('#csv').onclick = () => {
    const head = ['Code', 'Name', ...[...Array(days)].map((_, i) => String(i + 1)), 'P', 'HD', 'WO', 'L', 'A', 'Paid days'];
    const lines = [head, ...people.map((p) => { const s = sum(p); const g = grid[p.id] || {}; return [p.code || '', p.name, ...[...Array(days)].map((_, i) => g[i + 1] || ''), s.P, s.HD, s.WO, s.L, s.A, s.paid]; })];
    const csv = lines.map((r) => r.map((v) => `"${String(v).replace(/"/g, '""')}"`).join(',')).join('\n');
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([csv], { type: 'text/csv' }));
    a.download = `attendance-${site}-${month}.csv`; a.click();
  };
}

// ---------- Site leads (owner) ----------
async function renderPeople() {
  $('#app').innerHTML = shell('<p class="muted">Loading…</p>'); wire();
  const [mm, ms] = await Promise.all([
    sb.from('crm_members').select('user_id,name,phone,role,active,must_change').order('name'),
    sb.from('crm_member_sites').select('user_id,site_id'),
  ]);
  if (mm.error) { $('#main').innerHTML = `<p class="err">${esc(friendly(mm.error))}</p>`; return; }
  const sitesOf = {}; for (const x of ms.data || []) (sitesOf[x.user_id] ||= []).push(x.site_id);
  const sname = (id) => SITES.find((s) => s.id === id)?.name || id;
  $('#main').innerHTML = `
    <div class="row" style="margin-bottom:10px"><h2 style="margin:0;flex:1">Site leads</h2><button class="btn pri" id="add">Add a lead</button></div>
    <div class="card">${mm.data.map((u) => `
      <div class="person">
        <div class="pname">${esc(u.name)} <span class="muted">${esc(u.phone)} · ${u.role}${u.active ? '' : ' · switched off'}${u.role !== 'owner' && u.must_change ? ' · still on starting password' : ''}</span></div>
        <div class="muted">${u.role === 'lead' ? ((sitesOf[u.user_id] || []).map(sname).map(esc).join(', ') || 'No site yet') : 'All sites'}</div>
        ${u.role !== 'owner' ? `<div class="row" style="margin-top:8px">
          <button class="btn" data-edit="${u.user_id}">Sites</button>
          <button class="btn" data-pw="${u.user_id}">Reset password</button>
          <button class="btn" data-act="${u.user_id}" data-on="${u.active}">${u.active ? 'Switch off' : 'Switch on'}</button></div>` : ''}
      </div>`).join('')}</div>
    <dialog id="dlg"></dialog>`;
  const dlg = $('#dlg');
  const siteBoxes = (sel) => `<div class="sitebox">${SITES.map((s) => `<label><input type="checkbox" name="s" value="${esc(s.id)}" ${sel.includes(s.id) ? 'checked' : ''}>${esc(s.name)}</label>`).join('')}</div>`;
  $('#add').onclick = () => {
    dlg.innerHTML = `<form class="pad" id="af"><h2>Add a site lead</h2>
      <label class="f">Name<input name="name" required></label>
      <label class="f">Phone number<input name="phone" type="tel" inputmode="numeric" required></label>
      <label class="f">Starting password (8 or more, e.g. their mobile number; they must change it at first sign-in)<input name="pw" required minlength="8" autocomplete="new-password"></label>
      <label class="f">Role<select name="role"><option value="lead">Site lead</option><option value="admin">Admin (all sites)</option></select></label>
      <div class="muted" style="margin-bottom:6px">Sites</div>${siteBoxes([])}
      <p class="err" id="aerr"></p>
      <div class="row"><button class="btn pri" style="flex:1">Add</button><button class="btn" type="button" id="cx">Cancel</button></div></form>`;
    dlg.showModal(); $('#cx').onclick = () => dlg.close();
    $('#af').onsubmit = async (ev) => {
      ev.preventDefault(); const f = new FormData(ev.target);
      const r = await sb.rpc('crm_add_member', { p_name: String(f.get('name')).trim(), p_phone: digits(f.get('phone')), p_password: f.get('pw'), p_role: f.get('role'), p_sites: f.getAll('s') });
      if (r.error) { $('#aerr').textContent = friendly(r.error); return; }
      dlg.close(); toast('Added. Share the app link, phone number and starting password. They will set their own at first sign-in.'); renderPeople();
    };
  };
  for (const b of document.querySelectorAll('[data-edit]')) b.onclick = () => {
    const uid = b.dataset.edit;
    dlg.innerHTML = `<form class="pad" id="ef"><h2>Sites</h2>${siteBoxes(sitesOf[uid] || [])}<p class="err" id="eerr"></p>
      <div class="row"><button class="btn pri" style="flex:1">Save</button><button class="btn" type="button" id="cx">Cancel</button></div></form>`;
    dlg.showModal(); $('#cx').onclick = () => dlg.close();
    $('#ef').onsubmit = async (ev) => {
      ev.preventDefault(); const want = new FormData(ev.target).getAll('s'); const have = sitesOf[uid] || [];
      const add = want.filter((x) => !have.includes(x)).map((site_id) => ({ user_id: uid, site_id }));
      const del = have.filter((x) => !want.includes(x));
      if (add.length) { const r = await sb.from('crm_member_sites').insert(add); if (r.error) return ($('#eerr').textContent = friendly(r.error)); }
      if (del.length) { const r = await sb.from('crm_member_sites').delete().eq('user_id', uid).in('site_id', del); if (r.error) return ($('#eerr').textContent = friendly(r.error)); }
      dlg.close(); renderPeople();
    };
  };
  for (const b of document.querySelectorAll('[data-pw]')) b.onclick = () => {
    dlg.innerHTML = `<form class="pad" id="pf"><h2>Reset password</h2><label class="f">Starting password (8 or more). They must change it at next sign-in<input name="pw" required minlength="8" autocomplete="new-password"></label><p class="err" id="perr"></p>
      <div class="row"><button class="btn pri" style="flex:1">Save</button><button class="btn" type="button" id="cx">Cancel</button></div></form>`;
    dlg.showModal(); $('#cx').onclick = () => dlg.close();
    $('#pf').onsubmit = async (ev) => {
      ev.preventDefault(); const r = await sb.rpc('crm_set_password', { p_user: b.dataset.pw, p_password: new FormData(ev.target).get('pw') });
      if (r.error) return ($('#perr').textContent = friendly(r.error));
      dlg.close(); toast('Reset. They must set their own at next sign-in.'); renderPeople();
    };
  };
  for (const b of document.querySelectorAll('[data-act]')) b.onclick = async () => {
    const r = await sb.from('crm_members').update({ active: b.dataset.on !== 'true' }).eq('user_id', b.dataset.act);
    if (r.error) return toast(friendly(r.error));
    renderPeople();
  };
}

boot();
