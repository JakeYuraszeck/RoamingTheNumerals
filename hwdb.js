/* Roaming the Numerals: homework's mailbox online, shared by the teacher's Homework pages (teach-hw.js) and the
 * student's (homework.js).
 *
 * Homework is done while the teacher's page is closed, so it waits online, in Firebase's database (Firestore), set up
 * in hw-config.js. Each classroom that has homework has a document of its own under a long random key, and the key is
 * in the student's homework link: knowing it is what lets the student in. Only the teacher (signed in with Google)
 * can list the classrooms, assign, and grade. The teacher's folder keeps a full copy (classrooms/<CODE>/homework.json).
 *
 *   hw/<key>                 { name, teacher, student, t }                      the teacher writes
 *   hw/<key>/sets/<id>       an assignment { title, note, due, made, qs, res }  the teacher writes
 *   hw/<key>/tries/<id>      one try at a question { set, qi, vj, aj, ok, pic, t } (g: the teacher's grade)
 *   hw/<key>/chat/<id>       { by: 's' | 't', text, pic, quote, at, t, open (a student's, not answered yet) }
 *
 * Questions and versions go in as JSON text (qj, vj, aj): the database can't hold a list inside a list.
 *
 *   RTNHw.on()        homework can be used here (set up, or the test stand-in)
 *   RTNHw.open()      -> the database: get, set, merge, add, del, doc (watch one), col (watch a collection), auth
 *
 * For trying it out on one computer before Firebase is set up: localStorage 'rtn-hw-test' = '1' keeps everything
 * in this browser instead (tabs of the same site see each other's changes). Never for real students.
 */
(() => {
  'use strict';
  const SDK = 'https://www.gstatic.com/firebasejs/13.5.1/';
  const cfg = () => (window.RTN_HW_CONFIG && window.RTN_HW_CONFIG.projectId ? window.RTN_HW_CONFIG : null);
  const test = () => { try { return localStorage.getItem('rtn-hw-test') === '1'; } catch { return false; } };
  const ALPHA = 'abcdefghijkmnopqrstuvwxyzABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  const key = (n = 20) => Array.from(crypto.getRandomValues(new Uint32Array(n)), x => ALPHA[x % ALPHA.length]).join('');

  // ---------- Firebase ----------
  async function firebase() {
    const [A, F] = await Promise.all([import(SDK + 'firebase-app.js'), import(SDK + 'firebase-firestore.js')]);
    const app = A.initializeApp(cfg());
    let db;
    // Kept in the browser too, so work done offline goes up when the internet is back.
    try { db = F.initializeFirestore(app, { localCache: F.persistentLocalCache({ tabManager: F.persistentMultipleTabManager() }) }); }
    catch { db = F.getFirestore(app); }
    const list = snap => snap.docs.map(d => ({ ...d.data(), id: d.id, _pending: d.metadata.hasPendingWrites }));
    let auth = null, Au = null;
    async function getAuth() {
      if (!auth) { Au = await import(SDK + 'firebase-auth.js'); auth = Au.getAuth(app); await auth.authStateReady(); }
      return auth;
    }
    return {
      kind: 'firebase',
      async get(path) { const s = await F.getDoc(F.doc(db, path)); return s.exists() ? { ...s.data(), id: s.id } : null; },
      set: (path, data) => F.setDoc(F.doc(db, path), data),
      merge: (path, data) => F.setDoc(F.doc(db, path), data, { merge: true }),
      async add(col, data) { const id = key(16); await F.setDoc(F.doc(db, col + '/' + id), data); return id; },
      // add without waiting for the server: the id now, the writing in the background (offline, it waits)
      put(col, data) { const id = key(16); const p = F.setDoc(F.doc(db, col + '/' + id), data); return { id, done: p }; },
      del: path => F.deleteDoc(F.doc(db, path)),
      doc(path, cb, err) { return F.onSnapshot(F.doc(db, path), s => cb(s.exists() ? { ...s.data(), id: s.id } : null), e => err && err(e)); },
      col(path, cb, o = {}, err) {
        const ref = o.eq ? F.query(F.collection(db, path), F.where(o.eq[0], '==', o.eq[1])) : F.collection(db, path);
        return F.onSnapshot(ref, { includeMetadataChanges: true }, s => cb(list(s)), e => err && err(e));
      },
      auth: {
        async user() { const a = await getAuth(); return a.currentUser ? { email: a.currentUser.email, name: a.currentUser.displayName } : null; },
        async watch(cb) { const a = await getAuth(); return Au.onAuthStateChanged(a, u => cb(u ? { email: u.email, name: u.displayName } : null)); },
        async signIn() { const a = await getAuth(); await Au.signInWithPopup(a, new Au.GoogleAuthProvider()); },
        async signOut() { const a = await getAuth(); await Au.signOut(a); },
      },
    };
  }

  // ---------- the test stand-in: this browser only ----------
  function local() {
    const LS = 'rtn-hw-test-db', bc = 'BroadcastChannel' in window ? new BroadcastChannel('rtn-hw-test') : null;
    const read = () => { try { return JSON.parse(localStorage.getItem(LS) || '{}'); } catch { return {}; } };
    const watchers = new Set();
    const fire = () => { for (const w of watchers) w(); };
    const write = fn => { const all = read(); fn(all); localStorage.setItem(LS, JSON.stringify(all)); setTimeout(fire, 0); if (bc) bc.postMessage(1); };
    if (bc) bc.onmessage = () => fire();
    addEventListener('storage', e => { if (e.key === LS) fire(); });
    const kids = (all, col) => Object.keys(all).filter(p => p.startsWith(col + '/') && !p.slice(col.length + 1).includes('/'));
    const clone = v => JSON.parse(JSON.stringify(v));
    const TEACHER = { email: 'teacher@test', name: 'Test teacher' };
    let me = localStorage.getItem('rtn-hw-test-out') ? null : TEACHER;    // signed in until signed out
    const auths = new Set();
    function watch(compute, cb) {
      let last;
      const w = () => { const v = compute(read()), s = JSON.stringify(v); if (s !== last) { last = s; cb(clone(v)); } };
      watchers.add(w);
      setTimeout(w, 0);
      return () => watchers.delete(w);
    }
    return {
      kind: 'test',
      async get(path) { const d = read()[path]; return d ? { ...clone(d), id: path.split('/').pop() } : null; },
      async set(path, data) { write(all => { all[path] = clone(data); }); },
      async merge(path, data) { write(all => { all[path] = { ...(all[path] || {}), ...clone(data) }; }); },
      async add(col, data) { const id = key(16); write(all => { all[col + '/' + id] = clone(data); }); return id; },
      put(col, data) { const id = key(16); write(all => { all[col + '/' + id] = clone(data); }); return { id, done: Promise.resolve() }; },
      async del(path) { write(all => { for (const p of Object.keys(all)) if (p === path || p.startsWith(path + '/')) delete all[p]; }); },
      doc(path, cb) { return watch(all => (all[path] ? { ...all[path], id: path.split('/').pop() } : null), cb); },
      col(path, cb, o = {}) {
        return watch(all => kids(all, path).map(p => ({ ...all[p], id: p.split('/').pop() })).filter(d => !o.eq || d[o.eq[0]] === o.eq[1]), cb);
      },
      auth: {
        async user() { return me; },
        async watch(cb) { auths.add(cb); cb(me); return () => auths.delete(cb); },
        async signIn() { me = TEACHER; localStorage.removeItem('rtn-hw-test-out'); for (const f of auths) f(me); },
        async signOut() { me = null; localStorage.setItem('rtn-hw-test-out', '1'); for (const f of auths) f(me); },
      },
    };
  }

  let opened = null;
  window.RTNHw = {
    on: () => !!cfg() || test(),
    test,
    key,
    open() {
      if (!opened) opened = test() ? Promise.resolve(local()) : cfg() ? firebase().catch(e => { opened = null; throw e; }) : Promise.reject(new Error('Homework is not set up'));
      return opened;
    },
  };
})();
