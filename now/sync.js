// Now: private store in the Inkwell account (table docs, only the signed-in person's rows). Works offline: changes wait on the phone.
// Kinds: 'now' (one row now-conf: stops, timetable, holidays, work) and 'nowt' (homework, exams, to-dos, shifts).
// 'hw' = the homework list of Inkwell: shown here too, and ticked off there as well.
const URL_ = 'https://pubaedzrgrkjifmiqiew.supabase.co', KEY = 'sb_publishable_Wf2ZJlMsIHfVzaPZCu44fQ_5Ue4d8G5';
export const LS = {get(k, d){ try { return JSON.parse(localStorage.getItem('now.' + k)) ?? d; } catch { return d; } }, set(k, v){ try { v === null ? localStorage.removeItem('now.' + k) : localStorage.setItem('now.' + k, JSON.stringify(v)); return true; } catch { return false; } }};
export const store = {
  sess: LS.get('sess', null), rows: LS.get('rows', {}), err: '', full: false, onchange(){}, busy: null, again: false,
  save(){ this.full = !LS.set('rows', this.rows); if (this.full) this.err = 'The phone storage is full'; },
  // another tab of Now may have changed the store: continue with what is stored, so that this tab does not write over it
  load(){ if (this.full) return; this.sess = LS.get('sess', null); this.rows = LS.get('rows', {}); },
  async auth(grant, body){
    const r = await fetch(`${URL_}/auth/v1/token?grant_type=${grant}`, {method: 'POST', headers: {apikey: KEY, 'Content-Type': 'application/json'}, body: JSON.stringify(body), signal: AbortSignal.timeout(20000)}), j = await r.json().catch(() => ({}));
    if (!r.ok || !j.access_token) throw Object.assign(new Error(j.msg || j.error_description || j.message || 'Sign-in failed'), {status: r.status});
    this.sess = {at: j.access_token, rt: j.refresh_token, exp: Date.now() + (j.expires_in || 3600) * 1000, uid: j.user && j.user.id}; if (!LS.set('sess', this.sess)) this.full = true;
  },
  async signIn(email, password){
    await this.auth('password', {email, password});
    const old = LS.get('uid', null); if (old && old !== this.sess.uid) { this.rows = {}; this.save(); }   // another account: its rows never mix
    LS.set('uid', this.sess.uid);
  },
  signOut(){ this.sess = null; this.rows = {}; for (const k of ['sess', 'rows', 'uid', 'trips', 'follow', 'wx', 'home', 'seen']) LS.set(k, null); },
  async call(path, opt = {}, retry = true){
    if (this.sess.exp < Date.now() + 60000) await this.renew();
    const r = await fetch(URL_ + '/rest/v1/' + path, {...opt, cache: 'no-store', signal: AbortSignal.timeout(20000), headers: {apikey: KEY, Authorization: 'Bearer ' + this.sess.at, 'Content-Type': 'application/json'}});
    if (r.status === 401 && retry) { await this.renew(); return this.call(path, opt, false); }
    if (!r.ok) throw Object.assign(new Error('Server ' + r.status), {status: r.status});
    return r.json();
  },
  async renew(){
    const s = LS.get('sess', null); if (s && s.uid === this.sess.uid && s.rt !== this.sess.rt) { this.sess = s; if (s.exp > Date.now() + 60000) return; }   // renewed by another tab: a used token would end the session for both
    try { await this.auth('refresh_token', {refresh_token: this.sess.rt}); }
    catch (e) { if (e.status >= 400 && e.status < 500 && e.status !== 429) { this.sess = null; LS.set('sess', null); } throw e; }
  },
  // a change on the phone: p = the changed keys (null data = delete)
  put(id, kind, p){
    const o = this.rows[id] || {id, kind, data: {}, ts: null}, del = p === null;
    this.rows[id] = {...o, kind, data: del ? o.data : {...o.data, ...p}, deleted: del, up: Math.max(Date.now(), (o.up || 0) + 1), p: del ? null : {...(o.p || {}), ...p}, dirty: true, n: (o.n || 0) + 1};
    this.save(); this.onchange(); this.sync();
  },
  sync(){ if (this.busy) { this.again = true; return this.busy; } return this.busy = this.run().catch(e => { this.err = e.status ? e.message : 'Offline'; }).finally(() => { this.busy = null; this.onchange(); if (this.again) { this.again = false; this.sync(); } }); },
  async run(){
    if (!this.sess) return;
    for (let k = 0; k < 3; k++) {
      const got = []; for (let n = 1000; n === 1000;) { const g = await this.call(`docs?kind=in.(now,nowt,hw)&select=id,kind,data,deleted,updated_at,server_ts&order=id&limit=1000&offset=${got.length}`); n = g.length; got.push(...g); }   // the server sends at most 1000 rows at a time
      if (!this.sess) return;                                                       // signed out meanwhile
      const seen = new Set();
      for (const g of got) {
        seen.add(g.id); const o = this.rows[g.id];
        if (o && o.dirty) {                                                         // changed here too: only the changed keys win
          if (o.ts !== g.server_ts) { if (!o.deleted) o.data = {...(g.data || o.data), ...(o.p || o.data)}; o.up = Math.max(o.up, g.updated_at + 1); o.ts = g.server_ts; }
        } else this.rows[g.id] = {id: g.id, kind: g.kind, data: g.data || {}, deleted: g.deleted, up: g.updated_at, ts: g.server_ts};
      }
      for (const id of Object.keys(this.rows)) if (!seen.has(id) && !this.rows[id].dirty) delete this.rows[id];
      const mine = Object.values(this.rows).filter(o => o.dirty), sent = mine.map(o => o.n);
      if (mine.length) {
        const r = await this.call('rpc/docs_put', {method: 'POST', body: JSON.stringify({p_rows: mine.map(o => ({id: o.id, kind: o.kind, data: o.deleted ? null : o.data, deleted: !!o.deleted, updated_at: o.up, exp: o.ts || 'new'}))})});
        for (const x of r.ok) { const i = mine.findIndex(o => o.id === x.id), o = this.rows[x.id]; if (o) { o.ts = x.server_ts; if (o.n === sent[i]) { o.dirty = false; delete o.p; } else this.again = true; } }
        if (r.conflict.length) { this.save(); continue; }                           // changed on another device meanwhile: read, merge, try again
      }
      break;
    }
    this.err = ''; this.save();
  },
};
