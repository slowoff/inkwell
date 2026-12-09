/* Inkwell app, part 7b: page tabs and split view (2.11).
   Rafael: "add parallel opening of pages … like in windows 10 where u can push it to one side and split it".
   - Tabs: several pages stay open in a strip above the page (`PageTabs.list`, shown from two tabs on). Opening a page from
     the list replaces the active tab, like a browser; hold a page in the list (right-click with a mouse) for Open in new tab /
     Open on the left / Open on the right, or drag it onto the page. Tabs can be dragged too.
   - Split view: drag a page or a tab to the left or right edge of the page (the half lights up, like Windows snap) and the two
     pages sit side by side. The app draws one page at a time (one stage, one `cur`), so only one half is live: the other
     half (`#splitPane`) shows a picture of that page as it was left (`freeze`: the stage's paper, highlight and ink
     layers copied, pictures and text boxes cloned). Touching that half makes it the live one: the page you leave becomes the
     picture, so both stay where they are. State {L, R, act} in `PageTabs.st`; the stage sits on side `act`
     (#main data-split, a 50 % margin on the other side) and #splitPane fills the rest.
   Kept per device in localStorage inkwell.tabs; split view comes back after a restart (the other page is opened once for
   its picture). Phones (narrow) show neither; a window too narrow for two pages (< SPLIT_MIN) shows only the live one. */
'use strict';
const TABS_MAX = 12, SPLIT_MIN = 640;
const PageTabs = {
  list: [], st: null, snap: null, busy: false, loaded: false, ready: null, drag: null,
  save(){ if(this.loaded) LSset('inkwell.tabs', {list: this.list, split: this.st ? {L: this.st.L, R: this.st.R, act: this.st.act} : null}); },
  paneId(){ return this.st ? this.st[this.st.act === 'L' ? 'R' : 'L'] : null; },
  // where the page area is: the stage plus the room its margins give to the tab strip and the other half
  slot(){
    const sr = stage.getBoundingClientRect(), cs = getComputedStyle(stage);
    const ml = parseFloat(cs.marginLeft) || 0, mr = parseFloat(cs.marginRight) || 0, mt = parseFloat(cs.marginTop) || 0;
    return {sr, l: sr.left - ml, t: sr.top - mt, w: sr.width + ml + mr, h: sr.height + mt, top: sr.top};
  },
  narrow(){ return width() === 'narrow'; },
  room(){ return !this.narrow() && this.slot().w >= SPLIT_MIN; },
  shown(){ return !this.narrow() && !!cur && (this.list.length > 1 || !!this.st); },
  layout(){
    const m = $('main'), pane = $('splitPane'), strip = $('tabStrip');
    if(this.shown()) m.dataset.tabs = '1'; else delete m.dataset.tabs;
    let side = this.st && cur && !this.narrow() ? this.st.act : null;
    if(side){ m.dataset.split = side; if(this.slot().w < SPLIT_MIN) side = null; }
    if(!side) delete m.dataset.split;
    const s = this.slot(), sr = s.sr;
    pane.hidden = !side;
    if(side){
      const pw = Math.max(0, s.w - sr.width);
      Object.assign(pane.style, {left: (side === 'L' ? sr.right : s.l) + 'px', top: sr.top + 'px', width: pw + 'px', height: sr.height + 'px'});
      pane.classList.toggle('sp-r', side === 'L'); pane.classList.toggle('sp-l', side === 'R');
      const p = getDoc(this.paneId());
      $('spName').textContent = p ? (p.data.title || 'Untitled page') : '';
    }
    strip.hidden = !m.dataset.tabs;
    if(!strip.hidden) Object.assign(strip.style, {left: s.l + 'px', top: s.t + 'px', width: s.w + 'px', height: Math.max(0, sr.top - s.t) + 'px'});
    SR = sr;   // pointer positions: the stage may have moved without changing size (no resize then)
  },
  render(){
    const strip = $('tabStrip');
    if(!this.shown()){ strip.innerHTML = ''; this.layout(); return; }
    const pid = this.paneId(), side = id => this.st ? (this.st.L === id ? 'L' : this.st.R === id ? 'R' : '') : '';
    strip.innerHTML = this.list.map(id => {
      const p = getDoc(id); if(!p) return '';
      const t = esc(p.data.title || 'Untitled page'), on = cur && id === cur.id, sd = side(id);
      const ico = sd ? `<svg class="tab-side" viewBox="0 0 24 24" aria-hidden="true"><rect x="3" y="5" width="18" height="14" rx="2"/><path d="${sd === 'L' ? 'M3 5h9v14H3z' : 'M12 5h9v14h-9z'}" fill="currentColor" stroke="none" opacity=".45"/></svg>` : '';
      return `<div class="tab-it${on ? ' on' : ''}${id === pid ? ' beside' : ''}" data-tab="${id}" role="tab" aria-selected="${on ? 'true' : 'false'}"><button type="button" class="tab-go">${ico}<span>${t}</span></button><button type="button" class="tab-x" aria-label="Close tab ${t}" title="Close tab"><svg viewBox="0 0 24 24"><path d="M7 7l10 10M17 7 7 17"/></svg></button></div>`;
    }).join('');
    this.layout();
    const on = strip.querySelector('.tab-it.on');
    if(on){ const a = on.getBoundingClientRect(), b = strip.getBoundingClientRect(); if(a.left < b.left || a.right > b.right) on.scrollIntoView({block: 'nearest', inline: 'nearest'}); }
  },
  prune(){
    if(!this.loaded) return;
    const n = this.list.length;
    this.list = this.list.filter(id => getDoc(id));
    if(this.st && (!getDoc(this.st.L) || !getDoc(this.st.R))) this.close();
    else if(n !== this.list.length){ this.save(); this.render(); }
  },
  // openPage asks first: the page on the other half is not opened over this one, that half becomes the live one
  before(id, opts){
    if(opts.split || !this.st || !cur || id !== this.paneId() || $('splitPane').hidden) return false;
    this.activate();
    return true;
  },
  after(id, prev, opts){
    if(this.st){ this.st[this.st.act] = id; if(this.st.L === this.st.R){ this.st = null; this.setPane(null); } }
    if(!this.list.includes(id)){
      const i = prev ? this.list.indexOf(prev) : -1;
      if(i < 0) this.list.push(id);
      else if(opts.newTab) this.list.splice(i + 1, 0, id);
      else this.list[i] = id;   // like a browser: the page replaces the one in the active tab
    }
    while(this.list.length > TABS_MAX){
      const k = this.list.findIndex(x => x !== id && !(this.st && (x === this.st.L || x === this.st.R)));
      if(k < 0) break;
      this.list.splice(k, 1);
    }
    this.save(); this.render();
  },
  async go(id){
    if(!getDoc(id) || (cur && cur.id === id)) return;
    const p = getDoc(id), sec = getDoc(p.data.sec);
    ui.sec = p.data.sec; if(sec) ui.nb = sec.data.nb;
    await openPage(id, {keepStack: true});
    renderNav(); renderList();
  },
  async closeTab(id){
    const i = this.list.indexOf(id); if(i < 0) return;
    if(this.st && id === this.paneId()){ this.list.splice(i, 1); this.close(); return; }
    if(cur && id === cur.id){
      if(this.st){ this.list.splice(i, 1); this.save(); await this.activate(); this.close(); return; }
      const next = this.list[i + 1] || this.list[i - 1];
      this.list.splice(i, 1);
      if(next) await this.go(next); else this.render();
      this.save(); return;
    }
    this.list.splice(i, 1); this.save(); this.render();
  },
  // a picture of the live page as it is on screen, for the other half
  freeze(){
    if(!cur || !stage.offsetWidth) return null;
    try { if(rafId){ cancelAnimationFrame(rafId); frame(); } } catch(e){ console.warn('freeze frame', e); }
    const sr = stage.getBoundingClientRect(); if(sr.width < 2 || sr.height < 2) return null;
    const cw = Math.max(1, Math.round(sr.width * dpr)), ch = Math.max(1, Math.round(sr.height * dpr));
    const box = document.createElement('div');
    box.className = 'pane-snap'; box.setAttribute('aria-hidden', 'true');
    box.style.width = sr.width + 'px'; box.style.height = sr.height + 'px';
    box.style.background = getComputedStyle(stage).backgroundColor;
    const copy = (src, cls) => {
      if(!src || src.style.display === 'none') return;
      const r = src.getBoundingClientRect(); if(!r.width || !r.height) return;
      const kx = src.width / r.width, ky = src.height / r.height;
      const x0 = (sr.left - r.left) * kx, y0 = (sr.top - r.top) * ky, x1 = (sr.right - r.left) * kx, y1 = (sr.bottom - r.top) * ky;
      // only the part that exists (Safari draws nothing for a source rectangle outside the canvas)
      const a0 = Math.max(0, x0), b0 = Math.max(0, y0), a1 = Math.min(src.width, x1), b1 = Math.min(src.height, y1);
      if(a1 <= a0 || b1 <= b0) return;
      const c = document.createElement('canvas'); c.width = cw; c.height = ch; c.className = cls;
      c.style.width = sr.width + 'px'; c.style.height = sr.height + 'px';
      const fx = cw / (x1 - x0), fy = ch / (y1 - y0);
      c.getContext('2d').drawImage(src, a0, b0, a1 - a0, b1 - b0, (a0 - x0) * fx, (b0 - y0) * fy, (a1 - a0) * fx, (b1 - b0) * fy);
      box.appendChild(c);
    };
    const clone = (src, cls) => {
      const w = src.cloneNode(true);
      w.removeAttribute('id'); w.classList.add(cls);
      w.querySelectorAll('[id]').forEach(n => n.removeAttribute('id'));
      w.querySelectorAll('[contenteditable]').forEach(n => n.removeAttribute('contenteditable'));
      const a = src.querySelectorAll('input,textarea,select'), b = w.querySelectorAll('input,textarea,select');
      b.forEach((n, i) => { const o = a[i]; if(o){ n.value = o.value; if('checked' in o) n.checked = o.checked; } n.disabled = true; n.tabIndex = -1; });
      box.appendChild(w); return w;
    };
    copy(bgCv, 'sn-bg');
    const back = clone(worldBack, 'sn-back');
    copy(hlmCv, 'sn-hl');
    copy(inkCv, 'sn-ink');
    clone(worldFront, 'sn-front');
    // pictures that were not loaded yet (a page opened just for its picture): fill them in when they come
    const v = viewRect(), items = cur.items;
    let n = 0;
    back.querySelectorAll('.it-img.missing[data-id]').forEach(el => {
      const it = items.get(el.dataset.id);
      if(!it || n >= MAX_IMGS || it.x + it.w < v[0] || it.x > v[2] || it.y + it.h < v[1] || it.y > v[3]) return;
      n++;
      assetURL(it.a).then(u => {
        if(!u) return;
        const img = new Image(); img.decoding = 'async'; img.src = u; img.alt = '';
        img.style.cssText = 'width:100%;height:100%;display:block;border-radius:2px';
        el.querySelectorAll(':scope > span').forEach(x => x.remove());
        el.insertBefore(img, el.firstChild); el.classList.remove('missing');
      }).catch(() => {});
    });
    return {el: box, id: cur.id};
  },
  drop(s){ if(!s) return; s.el.querySelectorAll('canvas').forEach(c => { c.width = c.height = 0; }); s.el.remove(); },   // canvases let go at once (iPad memory)
  setPane(s, keep){
    const v = $('spView');
    if(this.snap && this.snap !== keep && this.snap !== s) this.drop(this.snap);
    this.snap = s || null;
    v.replaceChildren(...(s ? [s.el] : []));
  },
  // while the other page opens, its picture covers the stage, so the half does not flash the page just left
  cover(s){
    const c = document.createElement('div'), r = stage.getBoundingClientRect();
    c.className = 'sp-cover';
    Object.assign(c.style, {left: r.left + 'px', top: r.top + 'px', width: r.width + 'px', height: r.height + 'px'});
    c.appendChild(s.el); document.body.appendChild(c);
    return () => { this.drop(s); c.remove(); };
  },
  async frames(n = 2){ for(let i = 0; i < n; i++) await new Promise(r => requestAnimationFrame(r)); },
  // the other half becomes the live one
  async activate(){
    const st = this.st;
    if(!st || this.busy || !cur) return;
    const target = this.paneId();
    if(!getDoc(target)){ this.close(); return; }
    this.busy = true;
    let uncover = null;
    try {
      closeWheel(); finishEditing();
      saveCamSoon.flush();
      const old = this.snap;
      this.snap = null;
      const snap = this.freeze();
      st.act = st.act === 'L' ? 'R' : 'L';
      this.setPane(snap); this.layout();
      if(old && old.id === target) uncover = this.cover(old); else this.drop(old);
      await openPage(target, {split: true, keepStack: true});
      renderNav(); renderList();
      await this.frames();
    } finally { if(uncover) uncover(); this.busy = false; this.save(); this.render(); }
  },
  close(){ this.st = null; this.setPane(null); this.save(); this.render(); invalidate(); },
  swapSides(){
    const st = this.st; if(!st) return;
    [st.L, st.R] = [st.R, st.L]; st.act = st.act === 'L' ? 'R' : 'L';
    this.save(); this.render();
  },
  // put a page on one half ('L' / 'R'); the page you put there is the live one
  async place(id, side){
    if(!getDoc(id) || this.busy) return;
    if(!cur){ await this.go(id); return; }
    if(!this.room()){ toast('There is no room for two pages side by side here. Hide the notebooks or turn the iPad.'); if(cur.id !== id) await this.open(id, true); return; }
    const opp = side === 'L' ? 'R' : 'L', st = this.st;
    if(st){
      if(st[side] === id){ if(st.act !== side) await this.activate(); return; }
      if(st[opp] === id){ this.swapSides(); if(st.act !== side) await this.activate(); return; }
      if(st.act === side){ await this.open(id, true); return; }
      // the other half gets the page and becomes the live one; the page now live stays on its half as a picture
      this.busy = true;
      try {
        saveCamSoon.flush(); finishEditing();
        const snap = this.freeze();
        st.act = side; this.setPane(snap); this.layout();
        await this.open(id, true, true);
      } finally { this.busy = false; this.save(); this.render(); }
      return;
    }
    if(id === cur.id){
      // the open page to one side: the tab next to it goes on the other side
      const i = this.list.indexOf(id), other = this.list[i + 1] || this.list[i - 1];
      if(!other){ toast('Open a second page first: hold a page in the list and choose Open on the left or Open on the right.'); return; }
      await this.place(other, opp);
      if(this.st && this.st.act !== side) await this.activate();
      return;
    }
    this.busy = true;
    try {
      saveCamSoon.flush(); finishEditing();
      const snap = this.freeze();
      this.st = {[side]: id, [opp]: cur.id, act: side};
      this.setPane(snap); this.layout();
      await this.open(id, true, true);
    } finally { this.busy = false; this.save(); this.render(); }
  },
  async open(id, newTab, split){
    const p = getDoc(id); if(!p) return;
    const sec = getDoc(p.data.sec); ui.sec = p.data.sec; if(sec) ui.nb = sec.data.nb;
    await openPage(id, {keepStack: true, newTab: !!newTab, split: !!split});
    renderNav(); renderList();
  },
  async newTab(id){
    if(cur && cur.id === id) return;
    if(this.list.includes(id)){ await this.go(id); return; }
    await this.open(id, true);
  },
  /* ---------- drag a page or a tab onto the page: left / right half, or the middle for a tab ---------- */
  zoneAt(x, y){
    if(this.narrow() || !cur || $('main').offsetParent === null) return null;
    const s = this.slot(), b = s.t + s.h;
    if(x < s.l || x > s.l + s.w || y < s.t || y > b) return null;
    if(!$('tabStrip').hidden && y < s.top) return 'strip';
    const f = (x - s.l) / s.w;
    if(s.w >= SPLIT_MIN && f < 0.3) return 'L';
    if(s.w >= SPLIT_MIN && f > 0.7) return 'R';
    return 'mid';
  },
  showZone(z, what){
    const el = $('snapZone');
    if(!z || z === 'strip' && what === 'tab'){ el.hidden = true; return; }
    const s = this.slot(), top = s.top, h = s.t + s.h - top;
    const half = s.w / 2;
    const r = z === 'L' ? [s.l, top, half, h] : z === 'R' ? [s.l + half, top, half, h] : [s.l, top, s.w, h];
    Object.assign(el.style, {left: r[0] + 'px', top: r[1] + 'px', width: r[2] + 'px', height: r[3] + 'px'});
    $('snapLabel').textContent = z === 'L' ? 'Open on the left' : z === 'R' ? 'Open on the right' : what === 'tab' ? 'Show here' : 'Open in a new tab';
    el.hidden = false;
  },
  async dropOn(id, z, what){
    $('snapZone').hidden = true;
    if(!z) return;
    if(z === 'L' || z === 'R') await this.place(id, z);
    else if(what === 'page') await this.newTab(id);
    else await this.go(id);
  },
  boot(){
    const s = LSget('inkwell.tabs', null) || {};
    const keep = Array.isArray(s.list) ? s.list.filter(id => typeof id === 'string' && getDoc(id)) : [];
    for(const id of this.list) if(!keep.includes(id)) keep.push(id);
    this.list = keep.slice(0, TABS_MAX);
    this.loaded = true;
    this.ready = this.restore(s.split).catch(e => { console.warn('split view', e); this.st = null; this.setPane(null); })
      .then(() => { this.save(); this.render(); });
    return this.ready;
  },
  // split view after a restart: the other page is opened once for its picture, then the page that was live
  async restore(sp){
    if(!sp || !cur || this.narrow() || sp.L === sp.R || !getDoc(sp.L) || !getDoc(sp.R)) return;
    const side = sp.L === cur.id ? 'L' : sp.R === cur.id ? 'R' : null; if(!side) return;
    const opp = side === 'L' ? 'R' : 'L', mine = cur.id;
    for(const id of [sp.L, sp.R]) if(!this.list.includes(id)) this.list.push(id);
    this.st = {L: sp.L, R: sp.R, act: opp};
    this.layout();
    if(!this.room()){ this.st.act = side; return; }
    this.busy = true;
    try {
      await openPage(sp[opp], {split: true, keepStack: true});
      await this.frames(); await new Promise(r => setTimeout(r, 150));
      const snap = this.freeze();
      this.st.act = side; this.setPane(snap); this.layout();
      await openPage(mine, {split: true, keepStack: true});
      renderNav(); renderList();
    } finally { this.busy = false; }
  }
};

/* the other half: touch it to write there */
$('splitPane').addEventListener('pointerdown', e => {
  if(e.target.closest('#spClose')) return;
  if(e.pointerType === 'mouse' && e.button !== 0) return;
  e.preventDefault();
  PageTabs.activate();
});
$('spClose').addEventListener('click', e => { e.stopPropagation(); PageTabs.close(); });
$('splitPane').addEventListener('touchstart', e => { if(!e.target.closest('#spClose')) e.preventDefault(); }, {passive: false});

/* the strip: tap a tab to show it, × to close it, drag it to a side of the page or along the strip */
$('tabStrip').addEventListener('click', e => {
  if(Date.now() - (PageTabs.dragEnd || 0) < 400) return;
  const t = e.target.closest('[data-tab]'); if(!t) return;
  if(e.target.closest('.tab-x')) PageTabs.closeTab(t.dataset.tab);
  else PageTabs.go(t.dataset.tab);
});
$('tabStrip').addEventListener('pointerdown', e => {
  const t = e.target.closest('[data-tab]');
  if(!t || e.target.closest('.tab-x') || (e.pointerType === 'mouse' && e.button !== 0)) return;
  const d = PageTabs.drag = {el: t, id: t.dataset.tab, pid: e.pointerId, x: e.clientX, y: e.clientY, mouse: e.pointerType === 'mouse', on: false};
  if(!d.mouse) d.t = setTimeout(() => { if(PageTabs.drag === d && !d.on) tabDragBegin(d); }, RO_HOLD);
});
function tabDragBegin(d){
  const r = d.el.getBoundingClientRect();
  d.on = true; d.dx = d.x - r.left; d.dy = d.y - r.top;
  const g = d.el.cloneNode(true); g.classList.add('tab-ghost'); g.removeAttribute('data-tab');
  g.style.left = r.left + 'px'; g.style.top = r.top + 'px'; g.style.width = r.width + 'px';
  document.body.appendChild(g); d.ghost = g;
  d.el.classList.add('tab-drag'); document.body.classList.add('ro-on');
  try { d.el.setPointerCapture(d.pid); } catch {}
}
addEventListener('pointermove', e => {
  const d = PageTabs.drag; if(!d || e.pointerId !== d.pid) return;
  if(!d.on){
    const m = Math.hypot(e.clientX - d.x, e.clientY - d.y);
    if(d.mouse){ if(m > 6) tabDragBegin(d); else return; }
    else { if(m > 8){ clearTimeout(d.t); PageTabs.drag = null; } return; }   // a swipe scrolls the strip
  }
  e.preventDefault();
  d.ghost.style.left = (e.clientX - d.dx) + 'px'; d.ghost.style.top = (e.clientY - d.dy) + 'px';
  d.zone = PageTabs.zoneAt(e.clientX, e.clientY);
  PageTabs.showZone(d.zone, 'tab');
  d.lx = e.clientX;
}, {passive: false});
function tabDragEnd(e, cancel){
  const d = PageTabs.drag; if(!d || e.pointerId !== d.pid) return;
  PageTabs.drag = null; clearTimeout(d.t);
  if(!d.on) return;
  PageTabs.dragEnd = Date.now();
  d.ghost.remove(); d.el.classList.remove('tab-drag'); document.body.classList.remove('ro-on');
  $('snapZone').hidden = true;
  if(cancel) return;
  if(d.zone === 'strip'){   // along the strip: a new place among the tabs
    const l = PageTabs.list, rows = [...$('tabStrip').querySelectorAll('[data-tab]')].filter(x => x !== d.el);
    let at = rows.findIndex(x => { const b = x.getBoundingClientRect(); return d.lx < b.left + b.width / 2; });
    l.splice(l.indexOf(d.id), 1);
    at = at < 0 ? l.length : l.indexOf(rows[at].dataset.tab);
    l.splice(at, 0, d.id); PageTabs.save(); PageTabs.render();
    return;
  }
  PageTabs.dropOn(d.id, d.zone, 'tab').catch(err => console.warn('tab drop', err));
}
addEventListener('pointerup', e => tabDragEnd(e, false));
addEventListener('pointercancel', e => tabDragEnd(e, true));
$('tabStrip').addEventListener('touchmove', e => { if(PageTabs.drag && PageTabs.drag.on) e.preventDefault(); }, {passive: false});
$('tabStrip').addEventListener('contextmenu', e => { if(PageTabs.drag) e.preventDefault(); });

/* the page list: hold a page (right-click with a mouse) for the open menu */
let tabPopPage = null;
function tabMenu(id, anchor){
  if(PageTabs.narrow() || !getDoc(id)) return;
  tabPopPage = id;
  const two = PageTabs.room() && cur;
  $('tabPop').querySelectorAll('[data-open="L"],[data-open="R"]').forEach(b => { b.disabled = !two; });
  $('tabPop').querySelector('[data-open="tab"]').disabled = !!cur && cur.id === id;
  openPop('tabPop', anchor);
}
$('pageList').addEventListener('contextmenu', e => {
  const t = e.target.closest('.page-item[data-page]'); if(!t || ro) return;
  e.preventDefault(); tabMenu(t.dataset.page, t);
});
$('tabPop').addEventListener('click', e => {
  const b = e.target.closest('[data-open]'); if(!b || b.disabled) return;
  const id = tabPopPage; closePops();
  if(!id) return;
  if(b.dataset.open === 'tab') PageTabs.newTab(id);
  else PageTabs.place(id, b.dataset.open);
});

$('title').addEventListener('input', () => { if(PageTabs.shown()) PageTabs.render(); });
new ResizeObserver(() => PageTabs.layout()).observe($('main'));
addEventListener('resize', () => PageTabs.layout());
addEventListener('scroll', () => { if(PageTabs.shown()) PageTabs.layout(); }, true);
