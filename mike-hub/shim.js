// Small stand-in for the dashboard runtime the hub page was written for.
(function () {
  const calcs = {}, draws = {}, listeners = [];
  const store = { leads: null, leadstatus: null, leadlog: null, skills: null, market: null, errors: {} };
  let params = { region: 'northeast', timing: '', cat: '', status: '' };
  try { const saved = JSON.parse(localStorage.getItem('mh.p2') || '{}'); ['region', 'timing', 'cat', 'signal', 'sort'].forEach((k) => { if (saved[k] != null) params[k] = saved[k]; }); } catch (e) { /* ignore */ }
  function data(id) {
    if (store.errors[id]) return { status: 'error', data: null };
    if (id in store) return store[id] ? { status: 'ok', data: store[id] } : { status: 'loading', data: null };
    if (window.HUB_STATIC && window.HUB_STATIC[id]) return { status: 'ok', data: window.HUB_STATIC[id] };
    const c = calcs[id];
    if (c) {
      const ins = c.inputs.map((i) => data(i));
      if (ins.some((x) => x.status === 'error')) return { status: 'error', data: null };
      if (ins.some((x) => x.status !== 'ok')) return { status: 'loading', data: null };
      try { return { status: 'ok', data: c.fn(...ins.map((x) => x.data)) }; } catch (e) { console.error(id, e); return { status: 'error', data: null }; }
    }
    return { status: 'loading', data: null };
  }
  let pending = false;
  function run() {
    if (pending) return; pending = true;
    requestAnimationFrame(() => {
      pending = false;
      listeners.forEach((f) => { try { f(); } catch (e) { console.error(e); } });
      Object.entries(draws).forEach(([n, f]) => {
        document.querySelectorAll(`[data-draw="${n}"]`).forEach((el) => {
          try {
            if (typeof f === 'function') f(el);
            else { if (!el._m && f.mount) el._m = f.mount(el) || {}; f.update(el, el._m); }
          } catch (e) { console.error(n, e); }
        });
      });
    });
  }
  window.dash = {
    calc: (id, o) => { calcs[id] = o; },
    data,
    draw: (n, f) => { if (f) draws[n] = f; run(); },
    onData: (f) => { listeners.push(f); try { f(); } catch (e) { /* not ready */ } },
    params: () => params,
    setParams: (p) => { Object.entries(p).forEach(([k, v]) => { params[k] = v == null ? '' : v; }); try { localStorage.setItem('mh.p2', JSON.stringify(params)); } catch (e) { /* ignore */ } run(); },
    resetParams: () => { params = { region: 'northeast', timing: '', cat: '', status: '' }; run(); },
    setLink: (id) => { try { history.replaceState(null, '', '#' + id); } catch (e) { /* ignore */ } },
    colors: ['#2B59FF'],
    refresh: run,
  };
  window.HUB = { store, run };
  // only downloads are offered; saving goes through app.js
  window.claude = {
    use: async (name) => {
      if (name !== 'downloads') return null;
      return {
        save: async ({ filename, data, type }) => {
          const blob = data instanceof Blob ? data : new Blob([data], { type: type || 'application/octet-stream' });
          const a = document.createElement('a');
          a.href = URL.createObjectURL(blob); a.download = filename;
          document.body.appendChild(a); a.click();
          setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 4000);
        },
      };
    },
  };
})();
