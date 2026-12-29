(function () {
  const SB = 'https://klnsgxptxqurprrbaelg.supabase.co/rest/v1/rpc/';
  const KEY = 'sb_publishable_Y0ki_5T6Fn3Fq9eZ1n1Npg_lB9Xx1Qm';
  const gate = document.getElementById('gate');
  let hub = null, hubBundle = null;
  const form = document.getElementById('gate-form'), nameSel = document.getElementById('gate-name');
  const pin = document.getElementById('gate-pin'), msg = document.getElementById('gate-msg');
  const hint = document.getElementById('gate-hint'), pinLabel = document.getElementById('gate-pin-label');
  let members = [], aesKey = null, seed = null, skillsBundle = null;

  async function rpc(fn, args) {
    const res = await fetch(SB + fn, { method: 'POST', headers: { apikey: KEY, Authorization: 'Bearer ' + KEY, 'Content-Type': 'application/json' }, body: JSON.stringify(args || {}) });
    if (!res.ok) throw new Error('rpc ' + fn + ' ' + res.status);
    const t = await res.text();
    return t ? JSON.parse(t) : null;
  }
  const token = () => localStorage.getItem('mh.token');

  async function decrypt(path) {
    const buf = new Uint8Array(await (await fetch(path, { cache: 'no-cache' })).arrayBuffer());
    const pt = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: buf.slice(0, 12) }, aesKey, buf.slice(12));
    const stream = new Blob([pt]).stream().pipeThrough(new DecompressionStream('gzip'));
    return JSON.parse(await new Response(stream).text());
  }

  function showGate(text) {
    if (hub) hub.hidden = true;
    gate.hidden = false;
    msg.textContent = text || '';
    loadMembers();
  }
  async function loadMembers() {
    try { members = await rpc('garage_members') || []; } catch (e) { msg.textContent = "The sign-in list couldn't load. Check your connection and reload."; return; }
    const keep = nameSel.value || localStorage.getItem('mh.name') || '';
    nameSel.replaceChildren(...members.map((m) => new Option(m.name, m.name)));
    if (keep && members.some((m) => m.name === keep)) nameSel.value = keep;
    updateHint();
  }
  function updateHint() {
    const m = members.find((x) => x.name === nameSel.value);
    const first = m && !m.has_pin;
    pinLabel.textContent = first ? 'Choose a 6-digit PIN' : 'PIN';
    hint.textContent = first ? "First time in. Pick 6 digits you'll remember; you'll use them from now on." : 'Enter your 6-digit PIN.';
  }
  nameSel.addEventListener('change', updateHint);
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    const p = pin.value.trim();
    if (!/^[0-9]{6}$/.test(p)) { msg.textContent = 'The PIN is 6 digits.'; return; }
    const btn = form.querySelector('button'); btn.disabled = true; msg.textContent = '';
    try {
      const out = await rpc('garage_sign_in', { p_name: nameSel.value, p_pin: p });
      if (out && out.ok) {
        localStorage.setItem('mh.token', out.token); localStorage.setItem('mh.name', out.name);
        pin.value = ''; await start();
      } else {
        msg.textContent = out && out.error === 'locked' ? 'Too many wrong tries. Wait 15 minutes and try again.'
          : out && out.error === 'wrong' ? "That PIN doesn't match." : "That didn't work. Try again.";
      }
    } catch (err) { msg.textContent = "Couldn't reach the server. Check your connection and try again."; }
    btn.disabled = false;
  });

  async function loadData() {
    const out = await rpc('garage_data', { p_token: token() });
    if (!out || !out.ok) return false;
    if (!aesKey) {
      const raw = Uint8Array.from(atob(out.key), (c) => c.charCodeAt(0));
      aesKey = await crypto.subtle.importKey('raw', raw, 'AES-GCM', false, ['decrypt']);
    }
    if (!hub) await injectHub();
    if (!seed) seed = await decrypt('leads.bin');
    const byId = new Map(seed.map((r) => [r.id, r]));
    // Mike's area: anything from the old Northeast list stays out of his tabs and counts
    (out.leads || []).filter((r) => r.state === 'KY' || r.state === 'TN').forEach((r) => byId.set(r.id, Object.assign({}, byId.get(r.id) || {}, r)));
    const all = [...byId.values()];
    HUB.store.leads = (window.GH && GH.dedupeLeads) ? GH.dedupeLeads(all) : all; // the same truck added twice by the daily search shows once
    HUB.store.leadstatus = out.status || [];
    HUB.store.leadlog = out.log || [];
    HUB.me = out.me;
    return true;
  }

  function loadScript(src) {
    return new Promise((res, rej) => { const el = document.createElement('script'); el.src = src; el.onload = res; el.onerror = rej; document.head.appendChild(el); });
  }
  // the hub itself stays encrypted until someone signs in
  async function injectHub() {
    hubBundle = await decrypt('hub.bin');
    await Promise.all([
      window.d3 ? 0 : loadScript('https://cdn.jsdelivr.net/npm/d3@7/dist/d3.min.js'),
      window.JSZip ? 0 : loadScript('https://cdn.jsdelivr.net/npm/jszip@3.10.1/dist/jszip.min.js'),
    ]);
    window.HUB_STATIC = hubBundle.static;
    const st = document.createElement('style'); st.textContent = hubBundle.css; document.head.appendChild(st);
    gate.insertAdjacentHTML('afterend', hubBundle.html);
    hub = document.querySelector('.gh');
    hubBundle.scripts.forEach((code) => { const el = document.createElement('script'); el.textContent = code; document.body.appendChild(el); });
    setupHub();
  }
  let skillsLoading = false;
  document.addEventListener('click', (e) => { if (!skillsBundle && !skillsLoading && e.target.closest && e.target.closest('[data-goto="claude"], [data-tab="claude"]')) loadSkills(); }, true);
  async function loadSkills() {
    skillsLoading = true;
    try {
      skillsBundle = await decrypt('skills.bin');
      HUB.store.skills = skillsBundle.skills.map((r) => Object.assign({}, r, { zip: 'zip:' + r.name }));
    } catch (e) { console.error(e); HUB.store.errors.skills = true; skillsLoading = false; }
    HUB.run();
  }
  async function loadMarket() {
    try {
      const out = await rpc('garage_market', { p_token: token() });
      if (!out || !out.ok) throw new Error('market');
      HUB.store.market = out.market || [];
    } catch (e) { console.error(e); HUB.store.errors.market = true; }
    HUB.run();
  }
  async function start() {
    let ok = false;
    try { ok = await loadData(); } catch (e) { console.error(e); }
    if (!ok) { localStorage.removeItem('mh.token'); showGate(token() ? '' : ''); return; }
    gate.hidden = true; hub.hidden = false;
    HUB.run();
    // the skill library (about 1.8 MB) loads only when Claude setup is opened, not on every sign-in
    { const c = document.getElementById('claude'); if (c && !c.hidden && !skillsBundle && !skillsLoading) loadSkills(); } // opened straight onto Claude setup
    if (!HUB.store.market) { delete HUB.store.errors.market; loadMarket(); }
  }

  function setupHub() {
  // the old Northeast leads: the server answers only the Admin sign-in
  GH.retired = () => rpc('garage_retired', { p_token: token() });
  // saving goes to Supabase
  const flagUnsaved = (bad) => document.querySelectorAll('#unsaved').forEach((p) => { p.hidden = !bad; });
  GH.saveStatus = async (key, status) => {
    let ok = false;
    try { const r = await rpc('garage_set_status', { p_token: token(), p_lead: key, p_status: status }); ok = !!(r && r.ok); } catch (e) { /* offline */ }
    flagUnsaved(!ok);
    if (ok) { try { await loadData(); } catch (e) { /* keep showing */ } HUB.run(); }
    return ok;
  };
  GH.saveLog = async (entry) => {
    let ok = false;
    try { const r = await rpc('garage_add_log', { p_token: token(), p_lead: entry.lead, p_kind: entry.kind, p_note: entry.note || '' }); ok = !!(r && r.ok); } catch (e) { /* offline */ }
    flagUnsaved(!ok);
    if (ok) { try { await loadData(); } catch (e) { /* keep showing */ } HUB.run(); }
    return ok;
  };
  // saved deals and the listing in progress, shared by everyone signed in (switched on only once the server answers)
  const sharedApi = {
    list: async (kind) => { try { const r = await rpc('garage_saved_list', { p_token: token(), p_kind: kind }); return r && r.ok ? r.rows || [] : null; } catch (e) { return null; } },
    put: async (kind, id, name, data) => { let ok = false; try { const r = await rpc('garage_saved_put', { p_token: token(), p_kind: kind, p_id: id, p_name: name || '', p_data: data || {} }); ok = !!(r && r.ok); } catch (e) { /* offline */ } flagUnsaved(!ok); return ok; },
    del: async (kind, id) => { try { const r = await rpc('garage_saved_del', { p_token: token(), p_kind: kind, p_id: id }); return !!(r && r.ok); } catch (e) { return false; } },
  };
  sharedApi.list('deal').then((rows) => { if (rows === null) return; GH.shared = sharedApi; if (GH.pullDeals) GH.pullDeals(); if (GH.pullListing) GH.pullListing(); });
  const b64bytes = (b) => Uint8Array.from(atob(b), (c) => c.charCodeAt(0));
  const dlFail = () => document.querySelectorAll('.dl-off').forEach((p) => { p.hidden = false; });
  GH.saveUrl = async (url, filename, btn) => {
    const dl = await claude.use('downloads');
    try {
      let data, type;
      if (/\.pdf$/i.test(filename)) { data = b64bytes(hubBundle.handout); type = 'application/pdf'; }
      else if (/\.docx$/i.test(filename)) {
        if (!skillsBundle) throw new Error('skills not loaded');
        data = b64bytes(skillsBundle.docx); type = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';
      } else {
        const name = String(url).startsWith('zip:') ? url.slice(4) : filename.replace(/\.zip$/, '');
        if (!skillsBundle || !skillsBundle.zips[name]) throw new Error('zip not loaded');
        data = b64bytes(skillsBundle.zips[name]); type = 'application/zip';
      }
      await dl.save({ filename, data, type });
      if (btn) GH.flash(btn);
    } catch (e) { console.error(e); dlFail(); }
  };
  // the three setup-tab zip buttons used embedded files before
  document.querySelectorAll('.gh [data-dl$=".zip"]').forEach((b) => {
    const clone = b.cloneNode(true); b.replaceWith(clone);
    clone.addEventListener('click', () => GH.saveUrl('zip:' + clone.dataset.dl.replace(/\.zip$/, ''), clone.dataset.dl, clone));
  });
  document.getElementById('sign-out').addEventListener('click', async () => {
    try { await rpc('garage_sign_out', { p_token: token() }); } catch (e) { /* ignore */ }
    localStorage.removeItem('mh.token'); location.reload();
  });
  }
  document.addEventListener('visibilitychange', async () => {
    if (document.visibilityState === 'visible' && token() && hub && !hub.hidden) { try { if (await loadData()) HUB.run(); } catch (e) { /* ignore */ } }
  });

  if (token()) start(); else showGate('');
})();
