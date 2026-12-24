/* Optional cloud sync for Harry's own study history and word changes (Firebase Auth + Firestore).
   Loaded by index.html only when sync-config.js exists. Visitors never see it unless they open the page
   with ?dongbo once; only the account allowed by the Firestore rules can read or write anything.
   Model:
   - Stats: each device keeps its own history under devices.<deviceId>; the page adds every device's together.
     A device only ever writes its own slot, so nothing is double counted or overwritten.
   - Words: every add, delete or restore is one entry deck.<id> = { on, t, w }; the newest t wins.
   - Schedule (Nhớ / Quên): one entry srs.<id> = { k, due, t } per card; the newest t wins.
   A device only sends the entries that are newer than what it last saw in the cloud. */
const V = '10.12.2';
const OWNER_KEY = 'harry-sync-owner', DEV_KEY = 'harry-sync-device', LOG_KEY = 'harry-sync-deck-v1';

/* env is only for a local test with stand-ins; on the page everything comes from the browser. */
export async function start(cfg, env) {
  env = env || {};
  const win = env.window || window, document = env.document || win.document, localStorage = env.localStorage || win.localStorage;
  const location = env.location || win.location;
  const FC = win.FC; if (!FC || !cfg || !cfg.firebase) return;
  const params = new URLSearchParams(location.search);
  if (params.has('dongbo')) localStorage.setItem(OWNER_KEY, '1');
  const row = document.getElementById('syncRow'), txt = document.getElementById('syncText'), btn = document.getElementById('syncBtn');
  if (localStorage.getItem(OWNER_KEY) !== '1') return;   // hidden for everyone else
  row.hidden = false;

  const [{ initializeApp }, A, F] = env.firebase || await Promise.all([
    import(`https://www.gstatic.com/firebasejs/${V}/firebase-app.js`),
    import(`https://www.gstatic.com/firebasejs/${V}/firebase-auth.js`),
    import(`https://www.gstatic.com/firebasejs/${V}/firebase-firestore.js`)
  ]);
  const app = initializeApp(cfg.firebase), auth = A.getAuth(app), db = F.getFirestore(app);

  let dev = localStorage.getItem(DEV_KEY);
  if (!dev) { dev = 'd' + Date.now().toString(36) + Math.random().toString(36).slice(2, 8); localStorage.setItem(DEV_KEY, dev); }

  /* deck log: { id: { on, t, w? } } built from this device's changes */
  let log = {}; try { log = JSON.parse(localStorage.getItem(LOG_KEY) || '{}') || {}; } catch (e) {}
  const snap = st => ({ added: new Map(st.added.map(w => [w.id, w])), hidden: new Set(st.hidden) });
  let last = snap(FC.getStore());
  if (!Object.keys(log).length) {     // first run: record what this device already has, as older than any new change
    last.added.forEach((w, id) => { log[id] = { on: true, t: +id.slice(2) || 1, w }; });
    last.hidden.forEach(id => { log[id] = { on: false, t: 1 }; });
  }
  const saveLog = () => localStorage.setItem(LOG_KEY, JSON.stringify(log));
  saveLog();
  function diffStore() {
    const now = snap(FC.getStore()), t = Date.now();
    now.added.forEach((w, id) => { if (!last.added.has(id)) log[id] = { on: true, t, w }; });
    last.added.forEach((w, id) => { if (!now.added.has(id)) log[id] = { on: false, t }; });
    now.hidden.forEach(id => { if (!last.hidden.has(id)) log[id] = { on: false, t }; });
    last.hidden.forEach(id => { if (!now.hidden.has(id)) log[id] = { on: true, t }; });
    last = now; saveLog();
  }
  function storeFromLog() {
    const added = [], hidden = [];
    Object.keys(log).forEach(id => {
      const e = log[id];
      if (id.startsWith('u:')) { if (e.on && e.w) added.push(e.w); }
      else if (!e.on) hidden.push(id);
    });
    added.sort((a, b) => (+a.id.slice(2)) - (+b.id.slice(2)));
    return { added, hidden };
  }

  let user = null, ref = null, timer = null, unsub = null, seenDeck = {}, seenSrs = {};
  const newer = (mine, theirs) => Object.keys(mine).filter(id => !theirs[id] || (mine[id].t || 0) > (theirs[id].t || 0));
  const pick = (m, ids) => { const o = {}; ids.forEach(id => { o[id] = m[id]; }); return o; };
  const L = FC.L;
  function show(state) {
    if (state === 'out') { txt.textContent = L('Lịch sử chỉ ở máy này.', 'History is on this device only.'); btn.textContent = L('Đăng nhập để gộp các máy', 'Sign in to combine devices'); }
    else if (state === 'on') { txt.textContent = L('Đã đồng bộ với ', 'Synced with ') + (user.email || ''); btn.textContent = L('Đăng xuất', 'Sign out'); }
    else if (state === 'denied') { txt.textContent = L('Tài khoản này không được phép đồng bộ.', "This account isn't allowed to sync."); btn.textContent = L('Đăng xuất', 'Sign out'); }
    else if (state === 'err') { txt.textContent = L('Chưa đồng bộ được, sẽ thử lại.', "Couldn't sync yet, will retry."); }
  }
  btn.addEventListener('click', async () => {
    if (user) { await A.signOut(auth); return; }
    try { await A.signInWithPopup(auth, new A.GoogleAuthProvider()); }
    catch (e) { if (e && e.code === 'auth/popup-blocked') A.signInWithRedirect(auth, new A.GoogleAuthProvider()); }
  });

  async function push() {
    if (!ref) return;
    diffStore();
    const st = FC.getStats(), srs = FC.getSrs ? FC.getSrs() : {};
    const data = { devices: { [dev]: { days: st.days, learned: st.learned, t: Date.now() } } };
    const dIds = newer(log, seenDeck), sIds = newer(srs, seenSrs);
    if (dIds.length) data.deck = pick(log, dIds);
    if (sIds.length) data.srs = pick(srs, sIds);
    try {
      await F.setDoc(ref, data, { merge: true });
    } catch (e) { show(e && e.code === 'permission-denied' ? 'denied' : 'err'); }
  }
  win.FCSync = { dirty() { if (!ref) { diffStore(); return; } clearTimeout(timer); timer = setTimeout(push, 4000); } };

  A.onAuthStateChanged(auth, u => {
    user = u; if (unsub) { unsub(); unsub = null; } ref = null; seenDeck = {}; seenSrs = {};
    if (!u) { FC.setOthers([]); show('out'); return; }
    ref = F.doc(db, 'users', u.uid); show('on');
    unsub = F.onSnapshot(ref, d => {
      const data = d.exists() ? d.data() : {};
      const devs = data.devices || {};
      FC.setOthers(Object.keys(devs).filter(k => k !== dev).map(k => devs[k]));
      const remote = data.deck || {}; let changed = false;
      Object.keys(remote).forEach(id => { if (!log[id] || remote[id].t > log[id].t) { log[id] = remote[id]; changed = true; } });
      if (changed) { saveLog(); const st = storeFromLog(); last = snap(st); FC.setStore(st); }
      seenDeck = remote;
      const rs = data.srs || {}, srs = FC.getSrs ? Object.assign({}, FC.getSrs()) : null; let sch = false;
      if (srs) {
        Object.keys(rs).forEach(id => { if (!srs[id] || (rs[id].t || 0) > (srs[id].t || 0)) { srs[id] = rs[id]; sch = true; } });
        if (sch) FC.setSrs(srs);
      }
      seenSrs = rs;
      if (!d.exists() || newer(log, seenDeck).length || (srs && newer(srs, seenSrs).length)) push();
    }, e => show(e && e.code === 'permission-denied' ? 'denied' : 'err'));
    push();
  });
  win.addEventListener('pagehide', () => { if (ref) push(); });
}
