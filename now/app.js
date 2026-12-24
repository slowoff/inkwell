// Now: page, live data, entry. The logic is in core.js, the private store in sync.js.
import * as C from './core.js';
import {store, LS} from './sync.js';
const $ = id => document.getElementById(id), esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({'&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'}[c]));
const now = () => Date.now() / 1000, API = 'https://transport.opendata.ch/v1/';
const BIG = /<div class="big([^"]*)">(.*?)<\/div>/;
// touches the page only when something changed; a countdown changes only its own number, so VoiceOver keeps its place
const put = (el, html) => {
  if (el._h === html) return; const b = BIG.exec(html), rest = html.replace(BIG, '');
  if (b && el._rest === rest) { const n = el.querySelector('.big'); n.className = 'big' + b[1]; n.innerHTML = b[2]; } else el.innerHTML = html;
  el._h = html; el._rest = rest;
};
const enc = encodeURIComponent;

// ---------- own data ----------
let conf = null, confSrc = '';
const loadConf = () => {
  const r = store.rows['now-conf'], src = r && !r.deleted ? JSON.stringify(r.data) : ''; if (src === confSrc) return conf;
  confSrc = src; if (!src) return conf = null;
  const d = r.data; conf = {...d, tt: C.parseTimetable(d.timetable), stops: d.stops || [], via: d.via || null, viaWalk: d.viaWalk || 0, city: d.city || null, schoolWalk: d.schoolWalk ?? 10, free: d.free || [], work: d.work || null};
  return conf;
};
// homework from Inkwell has only a text: the subject is read from its first word
const items = () => Object.values(store.rows).filter(r => !r.deleted && r.data && (r.kind === 'nowt' || r.kind === 'hw')).map(r => {
  if (r.kind === 'nowt') return {id: r.id, ...r.data};
  const d = r.data, raw = (d.text || '').replace(/\s*\n\s*/g, ' ').trim(), w = /^\S+\s*/.exec(raw), p = C.parseQuick(raw, conf, now()), sub = d.sub || (p.type === 'hw' ? p.sub : null), cut = sub && w && C.parseQuick(w[0], conf, now()).sub === sub;
  return {id: r.id, type: d.type || 'hw', sub, due: d.due || '', at: d.at || 0, done: !!d.done, doneAt: d.doneAt || 0, text: (cut ? raw.slice(w[0].length) : raw) || 'Homework', raw, from: 'Inkwell'};
});
const kindOf = id => (store.rows[id] || {}).kind || 'nowt';
const place = (id) => id === 'work' ? {name: conf.work.label || 'Work', walk: conf.work.walk || 0} : {name: 'School', walk: conf.schoolWalk};

// ---------- live data ----------
const cache = LS.get('trips', {}), state = {err: '', loading: null};
const get = async (path) => {
  const ctl = new AbortController(), t = setTimeout(() => ctl.abort(), 12000);
  try { const r = await fetch(API + path, {signal: ctl.signal, cache: 'no-store'}); if (!r.ok) throw new Error(r.status === 429 ? 'Too many requests' : 'Bus service ' + r.status); return await r.json(); } finally { clearTimeout(t); }
};
const when = t => `${C.ymd(t)}%20${C.hm(t)}`, dt = t => `&date=${C.ymd(t)}&time=${C.hm(t)}`;
const viaName = () => conf.via.query || conf.via.label;
// one kind of question: {dir: 'out'|'back', to: 'city'|'school'|'work', limit?: be there by, from?: not before}
const keyOf = q => [q.dir, q.to, q.limit || '', q.from ? Math.floor(q.from / 60) : ''].join('|');
const load = async q => {
  const t0 = q.limit ? q.limit - 150 * 60 : q.from || Math.min(now(), follow && follow.dir === q.dir ? Math.min(follow.trip.leave, rideKey(follow.trip)) : Infinity), w = q.to === 'work' ? conf.work : null;   // the trip you are on stays in the lists after it has left
  const by = q.limit ? dt(q.limit + 3600) + '&isArrivalTime=1' : dt(t0);           // an hour more: the next train when a change is missed
  if (w) {                                                                    // work: the service's own connections, from both stops
    const js = await Promise.all(conf.stops.map(s => get(`connections?limit=${q.limit ? 10 : 6}&` + (q.dir === 'out' ? `from=${enc(s.id)}&to=${enc(w.stop)}` : `from=${enc(w.stop)}&to=${enc(s.id)}`) + by)));
    return C.best(js.flatMap((j, i) => C.tripsAny(j, conf.stops[i], place('work'), q.dir === 'back', conf.via && {name: conf.via.label, min: conf.viaWalk})));
  }
  const at = q.to === 'school' ? place('school') : null;
  if (q.dir === 'out') {                                                      // school and city: the departure lists of the stops, because the connections leave out some buses
    const [tr, ...b] = await Promise.all([get(`connections?limit=${q.limit ? 10 : 8}&from=${enc(viaName())}&to=${enc(conf.city.id)}` + by), ...conf.stops.map(s => get(`stationboard?id=${enc(s.id)}&limit=30&datetime=${when(t0)}`))]);
    return C.tripsOut(conf, b.map(j => C.readBoard(j, [{name: conf.via.label}])), C.readTrains(tr), at);
  }
  const [tr, ...b] = await Promise.all([get(`connections?limit=6&from=${enc(conf.city.id)}&to=${enc(viaName())}` + dt(t0)), ...(conf.via.bus ? [conf.via.bus].flat().map(x => 'id=' + enc(x)) : ['station=' + enc(viaName())]).map(x => get(`stationboard?${x}&limit=40&datetime=${when(t0)}`))]);   // the buses can stop on both sides of the station
  return C.tripsBack(conf, b.flatMap(j => C.readBoard(j, conf.stops.map(s => ({name: s.name, exact: true})))), C.readTrains(tr), at);
};
const canGo = q => conf && conf.stops.length && (q.to === 'work' ? conf.work && conf.work.stop : conf.via && conf.city);
const fresh = async (q, maxAge) => {
  const k = keyOf(q), c = cache[k]; if (!canGo(q) || state.loading === k || (c && now() - c.at < maxAge) || (state.failAt && now() - state.failAt < 15)) return;
  state.loading = k;
  try { const trips = await load(q); cache[k] = {at: now(), trips, q}; state.err = ''; state.failAt = 0; for (const x of Object.keys(cache)) if (now() - cache[x].at > 86400) delete cache[x]; LS.set('trips', cache); keepFollow(trips); }
  catch (e) { state.failAt = now(); state.err = e.name === 'AbortError' || e instanceof TypeError ? 'No connection' : e.message; }
  state.loading = null; draw();
};

// ---------- the trip you are on ----------
let follow = LS.get('follow', null);
const setFollow = (trip, dir, own, tab) => { follow = trip ? {trip, dir, own, tab} : null; LS.set('follow', follow); };
const rideKey = t => (t.legs.find(l => l.line) || {}).plan0;
const keepFollow = trips => { if (follow) setFollow(C.renew(follow.trip, trips, now()), follow.dir, follow.own, follow.tab); };

// ---------- weather ----------
let wx = LS.get('wx', null);
const weather = async () => {
  if (!conf || !conf.lat || (wx && now() - wx.at < 1200) || state.wxAt > now() - 60) return; state.wxAt = now();
  try {
    const j = await (await fetch(`https://api.open-meteo.com/v1/forecast?latitude=${(+conf.lat).toFixed(2)}&longitude=${(+conf.lon).toFixed(2)}&current=temperature_2m,precipitation,weather_code&hourly=precipitation,precipitation_probability&forecast_hours=14&timeformat=unixtime`)).json();
    wx = {at: now(), t: j.current.temperature_2m, wet: j.current.precipitation > 0, code: j.current.weather_code, h: j.hourly.time.map((t, i) => [t - 3600, j.hourly.precipitation[i] >= .1 && j.hourly.precipitation_probability[i] >= 50])}; LS.set('wx', wx); draw();
  } catch { /* the old value stays, or nothing is shown */ }
};
const wxText = t => {
  if (!wx || t - wx.at > 7200) return '';
  const h = wx.h.filter(x => x[0] + 3600 > t), snow = wx.code >= 71 && wx.code <= 77 || wx.code === 85 || wx.code === 86, what = snow ? 'Snow' : 'Rain', first = h.find(x => x[1]);
  return `${Math.round(wx.t)}°` + (wx.wet ? ` <b>${what} now</b>` : first && first[0] > t ? ` <b>${what} from ${C.hm(first[0])}</b>` : first ? ` <b>${what} soon</b>` : '');
};

// ---------- what to show ----------
let tab = null, tabAt = 0, sit = null, home = LS.get('home', 0), seen = LS.get('seen', null);   // home = when you were home again, seen = the way to go that was shown last
const view = t => {
  const its = items(), day = C.ymd(t);
  // home again: the end of the trip home that you follow
  if (follow && follow.dir === 'back' && follow.trip.end !== home) LS.set('home', home = follow.trip.end);
  sit = C.situation(conf, t, home && C.ymd(home) === day ? home : 0, its);
  const firstTo = sit.ls[0] && sit.ls[0].place, lastAt = sit.ls.length && sit.ls[sit.ls.length - 1].place;
  const goQ = {dir: 'out', to: firstTo, limit: sit.first}, city = (conf.city && conf.city.label) || 'City';
  const T = {out: {name: city, q: {dir: 'out', to: 'city'}}, back: {name: 'Home', q: {dir: 'back', to: 'city'}}};
  if (sit.mode === 'go') T.plan = {name: firstTo === 'work' ? 'Work' : 'School', q: goQ};
  if (sit.mode === 'eve') T.plan = {name: 'Tomorrow', q: goQ};
  if (sit.mode === 'school' || sit.mode === 'back') T.back.q = {dir: 'back', to: lastAt, from: sit.last};
  if (conf.work && sit.mode === 'free' && !conf.city) delete T.out;
  const auto = T.plan ? 'plan' : sit.mode === 'school' || sit.mode === 'back' ? 'back' : 'out';
  if (follow && follow.trip.end + 120 < t) setFollow(null);
  if (tab && (!T[tab] || t - tabAt > 1800)) tab = null;
  return {T, auto, cur: tab || (follow && follow.own && T[follow.tab] ? follow.tab : auto), its, day, t};
};
const IN = s => { s = Math.max(0, Math.ceil(s)); const m = Math.floor(s / 60); return s < 600 ? `${m}:${String(s % 60).padStart(2, '0')}` : m < 90 ? `${m}<small>min</small>` : `${Math.floor(m / 60)}:${String(m % 60).padStart(2, '0')}<small>h</small>`; };
const late = l => l.d0 > 0 ? ` <i class="d">+${l.d0}</i>` : '';
const urg = s => s < 60 ? ' r' : s < 300 ? ' w' : '';

const wayLine = (trip, t) => {
  const n = [{name: trip.legs[0].from, t: trip.legs[0].t0, p: true}, ...trip.legs.map((l, i) => ({name: l.to, t: l.t1, d: l.line ? l.d1 : 0}))];
  return `<div class="way" role="img" aria-label="${n.map((x, i) => `${C.hm(trip.legs[i] && trip.legs[i].line ? trip.legs[i].t0 : x.t)} ${esc(x.name)}`).join(', ')}">` + n.map((x, i) => {
    const l = trip.legs[i], stop = trip.legs[i] && trip.legs[i].line ? trip.legs[i] : null, tm = stop ? stop.t0 : x.t, d = stop ? stop.d0 : x.d, max = Math.min(11, Math.floor((Math.min(innerWidth, 520) - 42) / (n.length - 1) / 7.9)), name = x.name.length > max ? x.name.slice(0, max - 1) + '…' : x.name;
    const f = l ? t >= l.t1 ? 1 : t > l.t0 ? (t - l.t0) / (l.t1 - l.t0) : 0 : 0;
    return `<div class="nd${t >= x.t ? ' p' : stop || (trip.legs[i - 1] || {}).line ? ' t' : ''}"><span><b${d > 0 ? ' class="d"' : ''}>${C.hm(tm)}</b>${esc(name)}</span></div>` +
      (l ? `<div class="lg ${l.kind === 'walk' ? 'walk' : ''}${f === 1 ? ' done' : ''}">${f > 0 ? `<u${f < 1 ? ` style="width:calc(9px + (100% - 28px)*${f.toFixed(2)})"` : ''}></u>` : ''}</div>` : '');
  }).join('') + '</div>';
};
const chg = m => m < 0 ? '<b>the change no longer works</b>' : m < 3 ? `<b>only ${m} min to change</b>` : `${m} min to change`;
// "Bus 1, RE 2 platform 3 · 6 min to change"
const how = trip => {
  const m = C.tightest(trip);
  return trip.legs.filter(l => l.line).map(l => esc(l.line) + (l.kind === 'train' && l.pl ? ` platform ${esc(l.pl)}` : '')).join(', ') + (m === null ? '' : ' · ' + chg(m));
};
const hero = (trip, t, x) => {
  const p = C.phase(trip, t), L = x.limit, slack = L ? Math.floor((L - trip.end) / 60) : null, first = trip.legs.find(l => l.line), goal = trip.legs[trip.legs.length - 1].to, miss = C.tightest(trip) < 0;
  const tail = miss ? '' : L ? (slack === 0 ? `at ${x.to} on time` : slack > 0 ? `at ${x.to} ${slack} min early` : `<b>at ${x.to} ${-slack} min late</b>`) : `${esc(goal)} at ${C.hm(trip.end)}`;
  let lab, big, cls = '', say, sub = how(trip);
  if (p.i < 0) {
    const s = p.until - t, far = s >= 5400; lab = (x.tomorrow ? 'Tomorrow, leave at' : far ? 'Leave at' : 'Leave in'); big = far || x.tomorrow ? C.hm(trip.leave) : IN(s); if (!far && !x.tomorrow) cls = urg(s);
    say = trip.legs[0].kind === 'walk' && trip.legs[0].to !== first.from ? `Walk to ${esc(trip.legs[0].to)}` : trip.legs[0].kind === 'walk' && first.kind === 'train' && x.dir === 'out' ? `Walk to ${esc(first.from)}, train ${C.hm(first.t0)}${late(first)}` : `${C.hm(first.plan0)}${late(first)} from ${esc(first.from)}`;
    if (x.tomorrow && conf.ready) { const a = trip.leave - conf.ready * 60; sub = `Alarm ${C.hm(a)}${conf.wake && C.parts(a).min < conf.wake ? `, <b>${conf.wake - C.parts(a).min} min earlier than usual</b>` : ''}<br>` + sub; }
  } else if (p.done) { lab = 'You are there'; big = C.hm(trip.end); say = esc(goal); sub = ''; }
  else if (p.wait || (p.leg.kind === 'walk' && p.next && p.next.line)) {        // on foot to a stop, or waiting there
    const n = p.wait ? p.next : p.next, s = n.t0 - t; lab = `${esc(n.line)} leaves in`; big = IN(s); cls = p.wait ? '' : urg(s);
    say = `${C.hm(n.plan0)}${late(n)} from ${esc(n.from)}${n.kind === 'train' && n.pl ? `, platform ${esc(n.pl)}` : ''}`;
    sub = n.plNew ? `<b>New platform ${esc(n.pl)}</b>` : `${esc(n.to)} at ${C.hm(n.t1)}`;
  } else if (p.leg.line) {
    const n = p.next && (p.next.line ? p.next : trip.legs[p.i + 2] && trip.legs[p.i + 2].line ? trip.legs[p.i + 2] : null); lab = n ? `Change at ${esc(p.leg.to)} in` : `Get off at ${esc(p.leg.to)} in`; big = IN(p.leg.t1 - t);
    say = n ? `Then ${esc(n.line)}, ${C.hm(n.plan0)}${late(n)}${n.kind === 'train' && n.pl ? `, platform ${esc(n.pl)}` : ''}` : `${C.hm(p.leg.t1)}${p.leg.d1 > 0 ? ` <i>+${p.leg.d1}</i>` : ''} at ${esc(p.leg.to)}`;
    const gap = n && Math.floor((n.t0 - (p.next.line ? p.leg : p.next).t1) / 60); if (n && gap < 0) say = `<i>You will miss ${esc(n.line)}, ${C.hm(n.t0)}</i>`;
    sub = n ? gap < 0 ? '' : chg(gap) : p.next ? `Then ${Math.round((p.next.t1 - p.next.t0) / 60)} min on foot` : '';
  } else { lab = `${esc(goal)} in`; big = IN(trip.end - t); say = `On foot from ${esc(p.leg.from)}`; sub = ''; }
  return `<div class="lab"><span>${lab}</span><span>${tail}</span></div><div class="big${cls}">${big}</div><div class="say">${say}</div><div class="sub">${sub}</div>${x.note ? `<div class="sub"><b>${x.note}</b></div>` : ''}${wayLine(trip, t)}`;
};

const putGo = (a, b = '') => { put($('hero'), a); put($('more'), b); };   // the countdown changes every second, the buttons must not
const drawGo = v => {
  const c = v.T[v.cur]; if (!c || !canGo(c.q)) { putGo(c && conf.stops.length === 0 ? '<p class="none">Add your stops in the settings.</p>' : ''); return; }
  const q = c.q, k = cache[keyOf(q)], t = v.t, tomorrow = v.cur === 'plan' && sit.mode === 'eve';
  let trips = ((k && k.trips) || []).filter(C.works), main = null;
  if (!q.limit) { if (q.dir === 'out') trips = C.perTrain(trips); trips = trips.filter(x => x.leave > t - 30); }
  if (follow && follow.dir === q.dir && (follow.tab === v.cur)) main = follow.trip;
  if (!main && q.limit) {
    main = C.pickPlan(trips, q.limit) || null;
    // a new delay can make an earlier way the last one in time: you are not on it when you were told to take a later one
    const had = main && main.leave < t - 30 && seen && seen.q === keyOf(q) && seen.leave > main.leave && trips.filter(x => rideKey(x) === seen.ride).sort((a, b) => a.end - b.end)[0];
    if (had) main = had.leave < t - 30 ? had : C.pickPlan(trips.filter(x => x.leave > t - 30), q.limit);
    if (main && main.leave < t - 30 && k && k.q) { /* it has left: you are on it, unless you choose another way below */ setFollow(main, q.dir, false, v.cur); }
    if (!main) main = C.perTrain(trips).filter(x => x.leave > t - 30).sort((a, b) => a.end - b.end)[0] || null;
    if (main && !(seen && seen.q === keyOf(q) && seen.ride === rideKey(main) && seen.leave === main.leave)) LS.set('seen', seen = {q: keyOf(q), ride: rideKey(main), leave: main.leave});
  }
  if (!main) main = trips[0] || null;
  const age = k ? t - k.at : 0, note = state.err && (!k || age > 90) ? `${esc(state.err)}${k ? `, times from ${C.hm(k.at)}` : ''}` : '';
  if (!main) { putGo(`<p class="none">${note || (k && age < 90 ? 'No connection found.' : 'Loading buses…')}</p>`); return; }
  let alts = (q.limit ? C.perTrain(trips) : trips).filter(x => x.id !== main.id && x.leave > t - 30 && rideKey(x) !== rideKey(main));
  if (q.limit) alts = [...alts.filter(x => x.leave < main.leave).slice(-1), ...alts.filter(x => x.leave >= main.leave && x.end <= q.limit + 5400).slice(0, 2)]; else alts = alts.slice(0, 3);
  const alt = x => { const f = x.legs.find(l => l.line), lt = q.limit && x.end > q.limit ? Math.ceil((x.end - q.limit) / 60) : 0;
    return `<button class="alt" data-trip="${esc(x.id)}"><b>${C.hm(x.leave)}</b><span>${x.walkOnly && q.dir === 'out' && q.to !== 'work' ? `on foot, ${esc(f.line)} ${C.hm(f.plan0)}` : `${esc(f.line)} ${C.hm(f.plan0)}${late(f)} ${esc(f.from)}`}</span><span${lt ? ' class="late"' : ''}>${lt ? `${lt} min late` : `arrive ${C.hm(x.end)}`}</span></button>`; };
  const on = follow && follow.trip.id === main.id && follow.own, going = !q.limit && main.leave - t < 1800;
  putGo(hero(main, t, {limit: q.limit, to: q.to, tomorrow, dir: q.dir, note}), (on ? `<button class="pin" data-pin="0">Stop following</button>` : going && !(follow && follow.trip.id === main.id) ? `<button class="pin" data-pin="${esc(main.id)}">Follow this trip</button>` : '') + alts.map(alt).join(''));
  drawGo.trips = [main, ...alts]; drawGo.q = q; drawGo.cur = v.cur;
};
const drawLesson = v => {
  const el = $('lesson'); if (sit.mode !== 'school') { el.hidden = true; return; }
  const {cur, next, pause} = C.lessonNow(sit.ls, sit.day, v.t), w = l => esc(C.subName(conf, l.sub)) + (l.room ? `, ${esc(l.room)}` : ''); el.hidden = false;
  const s = C.at(sit.day, pause ? next.a : cur.b) - v.t, lastOne = !pause && !next;
  put(el, `<div class="lab"><span>${pause ? `${esc(C.subName(conf, next.sub))} starts in` : `${esc(C.subName(conf, cur.sub))} ends in`}</span><span>${sit.ls[sit.ls.length - 1].place === 'work' ? 'work' : 'school'} ends ${C.hm(sit.last)}</span></div><div class="big">${IN(s)}</div><div class="say">${lastOne ? cur.place === 'work' ? '' : 'Last lesson today' : `${C.mm(next.a)} ${w(next)}`}</div>`);
};
const drawDay = v => {
  const d = sit.on, el = $('day'); if (!d) { put(el, ''); return; }
  const ls = C.blocks(sit.ls), a = Math.floor(ls[0].a / 60) * 60, b = Math.ceil(ls[ls.length - 1].b / 60) * 60, X = m => ((m - a) / (b - a) * 100).toFixed(2), m = (v.t - C.at(d, 0)) / 60, n = C.daysTo(v.day, d);
  const head = n > 1 ? `${sit.free ? `${esc(sit.free[2] || 'Free')}, ` : ''}${sit.ls[0].place === 'work' ? 'work' : 'school'} ${n < 7 ? 'on ' + C.WDL[C.wday(d)] : `in ${n} days, ${C.dayText(d)}`}` : `${sit.ls[0].place === 'work' ? 'work' : 'school'} ${C.relDay(v.day, d)}`;
  const step = b - a > 480 ? 120 : 60, ticks = []; for (let q = a; q <= b; q += step) ticks.push(q);
  // when one block is too short for its name, all names get smaller, then shorter
  const px = l => (Math.min(innerWidth, 520) - 32) * (l.b - l.a) / (b - a) - 2, short = l => l.sub === 'WORK' ? 'Work' : l.sub, small = ls.some(l => short(l).length * 9.5 + 6 > px(l));
  const label = l => px(l) < 18 ? '' : esc(small ? short(l).slice(0, Math.floor(px(l) / 7.8)) : short(l));
  put(el, `<div class="lab"><span>${head[0].toUpperCase() + head.slice(1)}</span><span>${n > 6 ? '' : `${C.mm(ls[0].a)} to ${C.mm(ls[ls.length - 1].b)}`}</span></div><div class="bar${small ? ' s' : ''}" role="img" aria-label="${ls.map(l => `${C.mm(l.a)} ${esc(C.subName(conf, l.sub))}`).join(', ')}">` +
    ls.map(l => `<div class="${m >= l.b ? 'past' : m >= l.a ? 'on' : ''}" style="left:${X(l.a)}%;width:calc(${((l.b - l.a) / (b - a) * 100).toFixed(2)}% - 2px)" title="${C.mm(l.a)} to ${C.mm(l.b)} ${esc(C.subName(conf, l.sub))} ${esc(l.room)}">${label(l)}</div>`).join('') + (m > a && m < b ? `<u style="left:${X(m)}%"></u>` : '') +
    `</div><div class="ax" aria-hidden="true">${ticks.map(q => `<span style="left:${X(q)}%${q === b ? ';transform:translateX(-100%)' : ''}">${q / 60}</span>`).join('')}</div>`);
};
const drawList = v => {
  const open = C.sortItems(v.its, v.day), g = new Map(), done = v.its.filter(x => x.done).sort((a, b) => b.doneAt - a.doneAt).slice(0, 20);
  for (const x of open) { const k = !x.due ? 'z' : x.due < v.day ? '0' : x.due; if (!g.has(k)) g.set(k, []); g.get(k).push(x); }
  const subj = x => (x.type === 'exam' ? 'Exam ' : '') + (x.sub ? C.subName(conf, x.sub) : ''), hours = x => x.type === 'work' ? `Work${x.t1 ? ` ${C.mm(x.t0)} to ${C.mm(x.t1)}` : ''}` : '';
  const row = x => `<div class="it${x.type === 'exam' ? ' x' : ''}${x.done ? ' ok' : ''}"><button data-done="${esc(x.id)}" aria-label="${x.done ? 'Not done' : 'Done'}: ${esc([subj(x), hours(x), x.text].filter(Boolean).join(' '))}"></button><button data-edit="${esc(x.id)}">${!subj(x) ? '' : x.text || x.type === 'exam' ? `<em>${esc(subj(x))}</em> ` : esc(subj(x))}${hours(x)} ${esc(x.text)}${x.from ? ` <small>${esc(x.from)}</small>` : ''}</button></div>`;
  let h = [...g].map(([k, xs]) => { const n = k > '1' && k !== 'z' ? C.daysTo(v.day, k) : 0, name = k === '0' ? 'Late' : k === 'z' ? 'No date' : C.relDay(v.day, k); return `<h2${k === '0' ? ' class="late"' : ''}>${name[0].toUpperCase() + name.slice(1)}${n > 1 ? `<em>in ${n} days</em>` : ''}</h2>${xs.map(row).join('')}`; }).join('');
  // the shift changes: from two days before, ask for the hours of the next work day
  const askDay = conf.work && typeof conf.work.ask === 'number' ? [0, 1, 2].map(i => C.addDays(v.day, i)).find(d => C.wday(d) === conf.work.ask) : null;
  if (askDay && !(conf.work.off || []).includes(askDay) && !C.planOn(conf, askDay, v.its).some(x => x.place === 'work') && !v.its.some(x => x.type === 'work' && x.due === askDay)) {
    const last = v.its.filter(x => x.type === 'work' && x.t1 > x.t0 && x.due < askDay).sort((a, b) => b.due.localeCompare(a.due))[0], wd = C.WDL[C.wday(askDay)];
    h = `<h2>Work on ${wd}<em>${C.relDay(v.day, askDay)}</em></h2><div class="ask"><button data-ask="${askDay}">Add the hours</button>${last ? `<button data-same="${askDay}" data-a="${last.t0}" data-b="${last.t1}">${C.mm(last.t0)} to ${C.mm(last.t1)}</button>` : ''}<button data-off="${askDay}">No shift</button></div>` + h;
  }
  if (!open.length) h += `<p class="none">Nothing to do.${done.length ? '' : ' Type below, or paste a whole list from Notes.'}</p>`;
  if (done.length) h += `<details${drawList.open ? ' open' : ''}><summary>Done, ${done.length}</summary>${done.map(row).join('')}</details>`;
  put($('list'), h);
};
const draw = () => {
  if (!store.sess && !$('login').hidden && conf) return null;                    // the sign-in form stays open, for example when you come back from the password app
  loadConf(); const on = !!store.sess || !!conf, setOpen = !$('set').hidden;
  $('login').hidden = on || setOpen; $('wait').hidden = true; $('main').hidden = !conf || setOpen; $('bar').hidden = !conf || setOpen;
  if (!on || setOpen) return null;
  $('wait').hidden = !!conf; if (!conf) { $('wait').textContent = store.err ? `${store.err}. Trying again every minute.` : 'Loading…'; if (!store.busy && !store.err) openSet(true); return null; }
  const t = now(), v = view(t);
  put($('date'), C.dayText(v.day) + ' ' + C.hm(t)); put($('wx'), !store.sess ? '<button>Sign in again</button>' : store.full ? '<b>Phone storage full</b>' : store.err && store.err !== 'Offline' ? `<b>Not saved: ${esc(store.err)}</b>` : wxText(t));
  const names = [v.auto, ...['plan', 'out', 'back'].filter(k => v.T[k] && k !== v.auto)];
  put($('tabs'), names.map(k => `<button data-tab="${k}" aria-pressed="${k === v.cur}">${esc(v.T[k].name)}</button>`).join(''));
  $('main').classList.toggle('in', sit.mode === 'school'); drawLesson(v); drawGo(v); drawDay(v); drawList(v);
  return v;
};
// loads what the screen needs: often when it matters soon, rarely otherwise
const tick = () => {
  if (document.hidden) return; const v = draw(); if (!v) return;
  const q = v.T[v.cur] && v.T[v.cur].q; weather(); if (!q || !canGo(q)) return;
  const c = cache[keyOf(q)], mt = drawGo.trips && drawGo.trips[0], soon = q.limit || q.from ? !!mt && mt.leave - v.t < 3600 : true;
  fresh(q, !c ? 0 : soon ? 30 : 900);
};

// ---------- tap ----------
$('tabs').addEventListener('click', e => { const b = e.target.closest('[data-tab]'); if (!b) return; tab = b.dataset.tab; tabAt = now(); tick(); });
$('go').addEventListener('click', e => {
  const a = e.target.closest('[data-trip]'), p = e.target.closest('[data-pin]'); if (!a && !p) return;
  const id = a ? a.dataset.trip : p.dataset.pin, tr = drawGo.trips.find(x => x.id === id);
  if (tr) { setFollow(tr, drawGo.q.dir, true, drawGo.cur); } else setFollow(null);
  draw();
});
let toastT; const toast = (text, btn, fn) => { const el = $('toast'); el.hidden = false; el.firstElementChild.textContent = text; el.lastElementChild.textContent = btn || ''; el.lastElementChild.onclick = () => { el.hidden = true; if (fn) fn(); }; clearTimeout(toastT); toastT = setTimeout(() => el.hidden = true, 6000); };
$('list').addEventListener('click', e => {
  const d = e.target.closest('[data-done]'), x = e.target.closest('[data-edit]'), k = e.target.dataset;
  if (k.ask) { reset(); E.set = {due: k.ask}; txt.value = `work ${C.WD[C.wday(k.ask)].toLowerCase()} `; txt.focus(); showE(); return; }
  if (k.same) { store.put(newId(), 'nowt', {type: 'work', sub: null, due: k.same, text: '', t0: +k.a, t1: +k.b, at: Date.now(), done: false}); return; }
  if (k.off) { const w = conf.work; store.put('now-conf', 'now', {work: {...w, off: [...(w.off || []).filter(z => z >= C.addDays(k.off, -30)), k.off]}}); return; }
  if (d) { const id = d.dataset.done, it = store.rows[id]; if (!it) return; const was = !!it.data.done; store.put(id, kindOf(id), {done: !was, doneAt: was ? 0 : Date.now()}); if (!was) toast('Done', 'Undo', () => store.put(id, kindOf(id), {done: false, doneAt: 0})); }
  else if (x) edit(x.dataset.edit);
});
$('list').addEventListener('toggle', e => { drawList.open = e.target.open; }, true);

// ---------- entry ----------
const E = {id: null, set: {}, p: null}, txt = $('txt');
const parsed = () => {
  const p = {...(E.id ? {...E.base, text: txt.value.trim()} : C.parseQuick(txt.value, conf, now())), ...E.set};
  if (E.id && p.type === 'work') { const w = C.parseQuick('work ' + txt.value, conf, now()); Object.assign(p, {t0: w.t0, t1: w.t1, text: w.text}); }
  return p;
};
const showE = () => {
  const has = !!txt.value.trim(), p = E.p = parsed(); $('add').disabled = !has && !E.id; $('add').textContent = E.id ? 'Save' : 'Add';
  $('opts').hidden = !has && !E.id; if (!has && !E.id) return;
  for (const b of $('types').children) b.setAttribute('aria-pressed', b.dataset.t === p.type);
  const subs = [...new Set([...conf.tt.days.flat().map(l => l.sub), ...(p.sub ? [p.sub] : [])])]; put($('sub'), `<option value="">No subject</option>` + subs.map(s => `<option value="${esc(s)}">${esc(C.subName(conf, s))}</option>`).join(''));
  $('sub').value = p.sub || ''; $('subT').textContent = p.sub ? C.subName(conf, p.sub) : 'Subject'; $('subL').hidden = p.type === 'todo' || p.type === 'work'; const today = C.ymd(now());
  $('dueT').textContent = p.due ? C.relDay(today, p.due) + (p.guessed ? ', next lesson' : '') + (p.type === 'work' && p.t1 ? `, ${C.mm(p.t0)} to ${C.mm(p.t1)}` : p.type === 'work' ? ', type 8-17' : '') : 'Add a date';
  $('due').value = p.due || ''; $('noDue').hidden = !p.due; $('del').hidden = !E.id;
};
const reset = () => { E.id = null; E.set = {}; E.base = null; txt.value = ''; showE(); };
const edit = id => { const r = store.rows[id]; if (!r) return; const {type, sub, due, text, raw, t0, t1} = items().find(x => x.id === id); E.id = id; E.set = {}; E.base = {type, sub, due, t0, t1, text: (raw || text).trim()}; txt.value = E.text = type === 'work' && t1 ? `${C.mm(t0)}-${C.mm(t1)} ${text}`.trim() : raw || text; txt.focus(); showE(); };
const clean = p => ({type: p.type, sub: p.type === 'hw' || p.type === 'exam' ? p.sub || null : null, due: p.due || '', text: p.text.slice(0, 500).replace(/\0|[\ud800-\udbff]$/g, ''), t0: p.t0 ?? null, t1: p.t1 ?? null});
// only what you changed is saved: another phone may have changed the rest
const changed = (p, was) => Object.fromEntries(Object.entries(p).filter(([k, v]) => JSON.stringify(v) !== JSON.stringify(was[k])));
const newId = () => 'nowt-' + Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
const save = () => {
  if (!txt.value.trim() && !E.id) return; const p = clean(parsed()), r = store.rows[E.id];
  if (p.type === 'work' && !(p.t1 > p.t0)) { toast('Add the hours, such as 17-21'); return; }
  if (!p.text && !p.sub && p.type !== 'work') p.text = txt.value.trim() || (E.id ? E.base.text : ''); if (!p.text && !p.sub && p.type !== 'work') return;
  if (E.id) store.put(E.id, kindOf(E.id), r && !r.deleted ? changed(p, clean(E.base)) : p); else store.put(newId(), 'nowt', {...p, at: Date.now(), done: false});
  const was = E.id; reset(); if (was) txt.blur(); draw();
};
$('bar').addEventListener('submit', e => { e.preventDefault(); save(); });
txt.addEventListener('input', showE);
txt.addEventListener('blur', () => setTimeout(() => { if (E.id && txt.value === E.text && !Object.keys(E.set).length && !$('bar').contains(document.activeElement)) reset(); }, 200));
$('types').addEventListener('click', e => { const t = e.target.dataset.t; if (t) { E.set.type = t; if (!E.id && (t === 'todo' || t === 'work') && !E.set.due) { const q = C.parseQuick(t + ' ' + txt.value, conf, now()); Object.assign(E.set, {due: q.due, text: q.text, t0: q.t0, t1: q.t1}); } showE(); txt.focus(); } });
$('sub').addEventListener('change', e => { E.set.sub = e.target.value || null; if (!E.p.due || E.p.guessed) { E.set.due = E.set.sub ? C.nextLessonOf(conf, E.set.sub, C.ymd(now())) || '' : ''; E.set.guessed = !!E.set.due; } showE(); });
$('due').addEventListener('change', e => { E.set.due = e.target.value; E.set.guessed = false; showE(); });
$('noDue').addEventListener('click', () => { E.set.due = ''; E.set.guessed = false; showE(); txt.focus(); });
$('del').addEventListener('click', () => { const id = E.id, k = kindOf(id), old = {...store.rows[id].data}; store.put(id, k, null); reset(); txt.blur(); toast('Deleted', 'Undo', () => store.put(id, k, old)); });
// a pasted list: one entry per line
txt.addEventListener('paste', e => {
  const ls = (e.clipboardData.getData('text') || '').split(/\r?\n/).map(s => s.replace(/^\s*(?:[-–•*◦☐○]|\[ ?\]|\d+[.)])\s+/, '').trim()).filter(Boolean); if (ls.length < 2) return; e.preventDefault();
  const ids = ls.slice(0, 100).map((s, i) => { const p = C.parseQuick(s, conf, now()), id = newId() + i; if (p.type === 'work' && !(p.t1 > p.t0)) { p.type = 'todo'; p.due = ''; p.text = s; } store.put(id, 'nowt', {...clean({...p, text: p.text || s}), at: Date.now() + i, done: false}); return id; });
  toast(`${ids.length} added`, 'Undo', () => ids.forEach(id => store.put(id, 'nowt', null)));
});
// the bar stays above the keyboard
const vv = window.visualViewport; if (vv) { const f = () => { const k = vv.scale > 1.01 ? 0 : Math.max(0, innerHeight - vv.height - vv.offsetTop); document.documentElement.style.setProperty('--kb', k + 'px'); $('bar').classList.toggle('kb', k > 80); }; vv.addEventListener('resize', f); vv.addEventListener('scroll', f); }

// ---------- settings ----------
const lines = s => String(s || '').split('\n').map(x => x.trim()).filter(Boolean);
const openSet = first => {
  const d = openSet.d = (store.rows['now-conf'] && store.rows['now-conf'].data) || {}, w = d.work || {}, f = (id, label, v, ex = '') => `<label>${label}<input id="${id}" value="${esc(v ?? '')}" ${ex}></label>`, n = 'type="number" inputmode="numeric" min="0" max="240"';
  $('set').innerHTML = `<h1>${first ? 'Set up' : 'Settings'}</h1>
  <label>Timetable, one lesson per line<textarea id="sTT" rows="10" spellcheck="false" placeholder="Mo 08:00-08:45 EN 12">${esc(d.timetable)}</textarea></label>
  <label>Holidays, one per line<textarea id="sFree" rows="4" spellcheck="false" placeholder="2027-02-01 2027-02-14 Winter holidays">${esc((d.free || []).map(x => x.join(' ')).join('\n'))}</textarea></label>
  <label>Stops at home: number, name, minutes on foot<textarea id="sStops" rows="2" spellcheck="false" placeholder="8500000, Village, Oak, 5">${esc((d.stops || []).map(s => [s.id, s.name, s.walk].join(', ')).join('\n'))}</textarea></label>
  <div class="two">${f('sVia', 'Change at', (d.via || {}).label)}${f('sViaW', 'On foot from home, min', d.viaWalk, n)}${f('sCity', 'City station', (d.city || {}).label)}${f('sSchool', 'Station to school, min', d.schoolWalk ?? 10, n)}${f('sWake', 'Usual alarm', d.wake ? C.mm(d.wake) : '', 'type="time"')}${f('sReady', 'Alarm to door, min', d.ready, n)}</div>
  <label>Weekly shift, one per line<textarea id="sWork" rows="2" spellcheck="false" placeholder="Sa 08:00-17:00, or only Sa: the app asks for the hours">${esc([typeof w.ask === 'number' ? ['Mo', 'Tu', 'We', 'Th', 'Fr', 'Sa', 'Su'][w.ask] : '', ...Object.entries(w.days || {}).map(([k, x]) => `${['Mo', 'Tu', 'We', 'Th', 'Fr', 'Sa', 'Su'][k]} ${C.mm(x[0])}-${C.mm(x[1])}`)].filter(Boolean).join('\n'))}</textarea></label>
  <div class="two">${f('sWorkS', 'Stop at work', w.stop)}${f('sWorkW', 'Stop to work, min', w.walk, n)}</div>
  <p role="alert" id="sMsg"></p>
  <div class="row"><button>Save</button>${first ? '' : '<button type="button" id="sCancel">Cancel</button>'}<button type="button" class="out" id="sOut">Sign out</button></div>
  <p class="dim">${store.err ? esc(store.err) + '. Changes stay on this phone until it works again.' : 'Saved in your Inkwell account. Only you can read it.'}<br>Live times: transport.opendata.ch. Weather: open-meteo.com.</p>`;
  $('set').hidden = false; draw(); scrollTo(0, 0);
  if (!first) $('sCancel').onclick = closeSet;
  $('sOut').onclick = () => { const wait = Object.values(store.rows).filter(r => r.dirty).length; if (wait && !$('sOut').dataset.sure) { $('sOut').dataset.sure = 1; $('sMsg').textContent = `${wait} changes are not saved online yet. Tap Sign out again to lose them.`; return; } store.signOut(); location.reload(); };
};
const closeSet = () => { $('set').hidden = true; $('set').innerHTML = ''; draw(); scrollTo(0, 0); };
$('gear').addEventListener('click', () => { if (store.sess) openSet(false); else { $('main').hidden = $('bar').hidden = true; $('login').hidden = false; clearInterval(timer); } });
$('wx').addEventListener('click', e => { if (e.target.closest('button')) $('gear').click(); });
$('set').addEventListener('submit', e => {
  e.preventDefault(); const d = openSet.d, bad = [], v = id => $(id).value.trim();
  const tt = C.parseTimetable(v('sTT')); bad.push(...tt.bad);
  const free = lines(v('sFree')).map(l => { const m = /^(\d{4}-\d\d-\d\d)\s+(\d{4}-\d\d-\d\d)\s*(.*)$/.exec(l); if (!m || m[2] < m[1]) bad.push(l); return m && [m[1], m[2], m[3]]; });
  const stops = lines(v('sStops')).map(l => { const m = /^(\d+)\s*,\s*(.+?)\s*,\s*(\d+)$/.exec(l); if (!m) bad.push(l); return m && {id: m[1], name: m[2], label: m[2].replace(/^.*, */, ''), walk: +m[3]}; });
  const days = {}; let ask = null; for (const l of lines(v('sWork'))) { const only = ['mo', 'tu', 'we', 'th', 'fr', 'sa', 'su'].indexOf(l.toLowerCase()); if (only >= 0) { ask = only; continue; } const p = C.parseTimetable(l + ' WORK'), i = p.days.findIndex(x => x.length); if (i < 0) bad.push(l); else days[i] = [p.days[i][0].a, p.days[i][0].b]; }
  if (bad.length) { $('sMsg').textContent = `This line is not readable: ${bad[0]}`; $('sMsg').scrollIntoView({block: 'center'}); return; }
  const via = v('sVia'), city = v('sCity'), wake = v('sWake').split(':'), W = d.work || {};
  store.put('now-conf', 'now', changed({timetable: v('sTT'), free, stops, via: via ? {...(d.via && d.via.label === via ? d.via : {}), label: via} : null, viaWalk: +v('sViaW') || 0, city: city ? (d.city && d.city.label === city ? d.city : {id: city, label: city}) : null,
    schoolWalk: +v('sSchool') || 0, wake: wake.length > 1 ? +wake[0] * 60 + +wake[1] : 0, ready: +v('sReady') || 0, work: Object.keys(days).length || ask !== null || v('sWorkS') ? {...W, days, ask, stop: v('sWorkS'), walk: +v('sWorkW') || 0} : null}, d));
  for (const k of Object.keys(cache)) delete cache[k]; LS.set('trips', null); setFollow(null); closeSet(); tick();
});
$('login').addEventListener('submit', async e => {
  e.preventDefault(); const b = $('login').querySelector('button'), m = $('loginMsg'); b.disabled = true; m.textContent = 'Signing in';
  try { await store.signIn($('email').value.trim(), $('pass').value); $('pass').value = ''; await store.sync(); location.reload(); }
  catch (x) { m.textContent = x instanceof TypeError ? 'No connection.' : /invalid login/i.test(x.message) ? 'Wrong email or password.' : x.message; }
  b.disabled = false;
});

// ---------- start ----------
store.onchange = () => { if ($('set').hidden) draw(); };
const wake = () => { if (document.hidden) return; store.load(); store.sync(); tick(); };
addEventListener('storage', e => { if (e.key === 'now.rows' || e.key === 'now.sess') { store.load(); store.onchange(); } });   // another tab
document.addEventListener('visibilitychange', wake); addEventListener('online', () => { state.failAt = 0; wake(); });
const timer = setInterval(tick, 1000); setInterval(() => { if (!document.hidden) store.sync(); }, 60000);
wake(); if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(() => {});
