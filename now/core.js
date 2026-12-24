// Now: the logic, without page, network or storage. Used by app.js and by the tests (node).
// All times are epoch seconds. Clock and calendar are always Swiss, wherever the phone is.
export const TZ = 'Europe/Zurich';
const F = new Intl.DateTimeFormat('en-GB', {timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23'});
export const parts = t => {
  const o = {}; for (const p of F.formatToParts(new Date(t * 1000))) if (p.type !== 'literal') o[p.type] = +p.value;
  return {y: o.year, m: o.month, d: o.day, h: o.hour, i: o.minute, s: o.second, min: o.hour * 60 + o.minute};
};
const p2 = n => String(n).padStart(2, '0');
export const ymd = t => { const p = parts(t); return `${p.y}-${p2(p.m)}-${p2(p.d)}`; };
export const hm = t => { const p = parts(t); return `${p2(p.h)}:${p2(p.i)}`; };
export const mm = m => `${p2(Math.floor(m / 60))}:${p2(m % 60)}`;
// day text + minute of the day -> epoch seconds
export const at = (day, min) => {
  const [y, m, d] = day.split('-').map(Number), guess = Date.UTC(y, m - 1, d, 0, min) / 1000;
  const off = t => { const p = parts(t); return Date.UTC(p.y, p.m - 1, p.d, p.h, p.i, p.s) / 1000 - t; };
  const t = guess - off(guess); return guess - off(t);
};
export const addDays = (day, n) => new Date(Date.parse(day + 'T12:00:00Z') + n * 864e5).toISOString().slice(0, 10);
export const wday = day => (new Date(day + 'T12:00:00Z').getUTCDay() + 6) % 7;   // 0 = Monday
export const daysTo = (from, to) => Math.round((Date.parse(to + 'T12:00:00Z') - Date.parse(from + 'T12:00:00Z')) / 864e5);
export const WD = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
export const WDL = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'];
export const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
export const dayText = day => { const [, m, d] = day.split('-').map(Number); return `${WD[wday(day)]} ${d} ${MON[m - 1]}`; };
export const relDay = (today, day) => {
  const n = daysTo(today, day);
  return n === 0 ? 'today' : n === 1 ? 'tomorrow' : n === -1 ? 'yesterday' : n > 1 && n < 7 ? WDL[wday(day)] : dayText(day);
};

// ---------- timetable ----------
// Text, one lesson per line: "Mo 08:10-08:55 EN A12". Lines it cannot read are returned in bad.
const DAYS = {mo: 0, di: 1, mi: 2, do: 3, fr: 4, sa: 5, so: 6, tu: 1, we: 2, th: 3, su: 6};
export const parseTimetable = text => {
  const days = [[], [], [], [], [], [], []], bad = [];
  for (const line of String(text || '').split(/[\n;]+/)) {
    if (!line.trim()) continue;
    const m = /^\s*([a-z]{2})[a-z]*\.?\s+(\d{1,2})[:.](\d\d)\s*[-–]\s*(\d{1,2})[:.](\d\d)\s+(\S+)\s*(.*)$/i.exec(line), wd = m && DAYS[m[1].toLowerCase()];
    const a = m && +m[2] * 60 + +m[3], b = m && +m[4] * 60 + +m[5];
    if (!m || wd === undefined || !(b > a) || b > 1440) { bad.push(line.trim()); continue; }
    days[wd].push({a, b, sub: m[6].toUpperCase(), room: m[7].trim()});
  }
  days.forEach(d => d.sort((x, y) => x.a - y.a));
  return {days, bad};
};
export const freeOn = (conf, day) => (conf.free || []).find(f => day >= f[0] && day <= f[1]) || null;
export const lessonsOn = (conf, day) => freeOn(conf, day) ? [] : (conf.tt.days[wday(day)] || []);
export const nextSchoolDay = (conf, day, incl) => { for (let i = incl ? 0 : 1; i < 90; i++) { const d = addDays(day, i); if (lessonsOn(conf, d).length) return d; } return null; };
// lessons after each other in the same subject and room become one block
export const blocks = ls => ls.reduce((o, l) => { const p = o[o.length - 1]; if (p && p.sub === l.sub && p.room === l.room && l.a - p.b <= 5) { p.b = l.b; p.n++; } else o.push({...l, n: 1}); return o; }, []);
export const nextLessonOf = (conf, sub, day) => { for (let i = 1; i < 60; i++) { const d = addDays(day, i); if (lessonsOn(conf, d).some(l => l.sub === sub)) return d; } return null; };

// Everything with a place on one day: lessons and shifts. Shifts: the weekly one (conf.work.days) or, for one date, an entry of type work.
export const planOn = (conf, day, items = []) => {
  const w = conf.work || {}, own = items.filter(x => x.type === 'work' && !x.done && x.due === day && x.t1 > x.t0).map(x => ({a: x.t0, b: x.t1})), wk = (w.days || {})[wday(day)];
  const sh = (own.length ? own : wk && !(w.off || []).includes(day) ? [{a: wk[0], b: wk[1]}] : []).map(x => ({...x, sub: 'WORK', room: '', place: 'work'}));
  return [...lessonsOn(conf, day).map(l => ({...l, place: 'school'})), ...sh].sort((x, y) => x.a - y.a);
};
export const nextPlanDay = (conf, day, items) => { for (let i = 1; i < 90; i++) { const d = addDays(day, i); if (planOn(conf, d, items).length) return d; } return null; };

export const SUBJECTS = {MA: 'Maths', EN: 'English', DE: 'German', FR: 'French', GP: 'History & politics', WR: 'Economics & law', NW: 'Science', IDPA: 'IDPA', WORK: 'Work'};
export const subName = (conf, s) => (conf && conf.subjects && conf.subjects[s]) || SUBJECTS[s] || s;

// ---------- timetable service (transport.opendata.ch) ----------
const num = x => typeof x === 'number' && isFinite(x) ? x : 0;
const isAt = (n, want) => { n = String(n || ''); return n === want || n.startsWith(want + ',') || n.startsWith(want + ' '); };
// departures of one stop that also call at one of the wanted places later. want = [{name, exact}]
export const readBoard = (json, want) => (json.stationboard || []).flatMap(e => {
  const dep = num(e.stop && e.stop.departureTimestamp), delay = num(e.stop && e.stop.delay); if (!dep) return [];
  const out = [];
  (e.passList || []).slice(1).forEach(p => {
    const w = want.findIndex(x => x.exact ? p.station && p.station.name === x.name : isAt(p.station && p.station.name, x.name)), arr = num(p.arrivalTimestamp);
    if (w >= 0 && arr >= dep && !out.some(o => o.w === w)) out.push({w, dep, delay, arr, arrDelay: typeof p.delay === 'number' ? p.delay : delay, line: `${e.category === 'B' ? 'Bus' : e.category || ''} ${e.number || ''}`.trim(), to: e.to || '', live: (e.stop.delay ?? null) !== null, pl: e.stop.platform || ''});
  });
  return out;
});
const lineOf = j => { const c = j.category === 'B' ? 'Bus' : j.category || ''; return `${c} ${j.number && String(j.number).length < 5 ? j.number : ''}`.trim(); };
const short = s => { const n = String((s && s.name) || '?'), m = /^(.*?), *(.*)$/.exec(n); return !m ? n : /^bahnhof/i.test(m[2]) ? m[1] : m[2]; };
export const readTrains = json => (json.connections || []).flatMap(c => {
  const s = (c.sections || []).filter(x => x.journey); if (!s.length || !c.from || !c.to || (c.sections[0] && !c.sections[0].journey)) return [];
  const dep = num(c.from.departureTimestamp), arr = num(c.to.arrivalTimestamp), delay = num(c.from.delay); if (!dep || !arr) return [];
  const one = (j, a, z, x = {}) => ({dep: num(a.departureTimestamp), arr: num(z.arrivalTimestamp), delay: num(a.delay), arrDelay: typeof z.delay === 'number' ? z.delay : num(a.delay), line: lineOf(j), pl: (a.prognosis && a.prognosis.platform) || a.platform || '', plNew: !!(a.prognosis && a.prognosis.platform && a.platform && a.prognosis.platform !== a.platform), live: (a.delay ?? null) !== null, ...x});
  // a connection with a change: every train on its own, so that you see where to get off
  const parts = s.length > 1 ? s.map(x => one(x.journey, x.departure || {}, x.arrival || {}, {at: short(x.arrival && x.arrival.station)})) : null, ok = parts && parts.every(x => x.dep && x.arr);
  return [one(s[0].journey, c.from, c.to, {changes: num(c.transfers), ...(ok ? {parts, broken: parts.some((x, i) => i && D(x) < A(parts[i - 1]))} : {})})];
});
// real times: with the delay
const D = x => x.dep + x.delay * 60, A = x => x.arr + x.arrDelay * 60;
const CHANGE = 2;   // minutes between bus and train that are enough

// ---------- trips ----------
// A trip = legs with real start and end. leave = when to go, end = when you are there.
const leg = (kind, from, to, t0, t1, x = {}) => ({kind, from, to, t0, t1, ...x});
const ride = (kind, from, to, x) => leg(kind, from, to, D(x), A(x), {plan0: x.dep, plan1: x.arr, d0: x.delay, d1: x.arrDelay, line: x.line, pl: x.pl, plNew: x.plNew, dir: x.to, live: x.live, changes: x.changes || 0});
const byTrain = (from, to, x) => x.parts ? x.parts.map((y, i) => ride('train', i ? x.parts[i - 1].at : from, i < x.parts.length - 1 ? y.at : to, y)) : [ride('train', from, to, x)];
const fin = (id, legs) => ({id, legs, leave: legs[0].t0, end: legs[legs.length - 1].t1, walkOnly: !legs.some(l => l.kind === 'bus')});

// From home to the city. boards[i] belongs to conf.stops[i]. dest = {name, walk} is added after the train (0 = ends at the station).
export const tripsOut = (conf, boards, trains, dest) => {
  const all = [], tail = (t, x) => dest && dest.walk ? [leg('walk', conf.city.label, dest.name, A(t), A(t) + dest.walk * 60)] : [];
  boards.forEach((b, i) => b.forEach(x => {
    const st = conf.stops[i], ready = A(x) + CHANGE * 60;
    let t = null; for (const y of trains) if (D(y) >= ready && !y.broken && (!t || A(y) < A(t))) t = y;
    if (!t) return;
    all.push(fin(`${st.id}-${x.dep}-${t.dep}`, [leg('walk', 'Home', st.label, D(x) - st.walk * 60, D(x)), ride('bus', st.label, conf.via.label, x), ...byTrain(conf.via.label, conf.city.label, t), ...tail(t)]));
  }));
  if (conf.viaWalk) for (const t of trains) all.push(fin(`walk-${t.dep}`, [leg('walk', 'Home', conf.via.label, D(t) - conf.viaWalk * 60, D(t)), ...byTrain(conf.via.label, conf.city.label, t), ...tail(t)]));
  return all;
};
// one trip per train: the one that lets you leave home last
export const perTrain = trips => {
  const m = new Map();
  for (const t of trips) { const k = (t.legs.find(l => l.kind === 'train') || t.legs[0]).plan0 || t.id, o = m.get(k); if (!o || t.leave > o.leave || (t.leave === o.leave && !t.walkOnly)) m.set(k, t); }
  return [...m.values()].sort((a, b) => a.leave - b.leave);
};
// the latest way that is in time. On foot to the train only when no bus works.
export const pickPlan = (trips, limit) => {
  const ok = trips.filter(t => t.end <= limit && works(t)).sort((a, b) => b.leave - a.leave || a.end - b.end);
  return ok.find(t => !t.walkOnly) || ok[0] || null;
};
// From the city home. boards = buses from the station; x.w = index of the stop at home.
export const tripsBack = (conf, buses, trains, from) => trains.map(t => {
  const ready = A(t) + CHANGE * 60, foot = conf.viaWalk ? A(t) + conf.viaWalk * 60 : Infinity;
  let b = null, home = Infinity;
  for (const x of buses) { const h = A(x) + conf.stops[x.w].walk * 60; if (D(x) >= ready && h < home) { b = x; home = h; } }
  const head = from && from.walk ? [leg('walk', from.name, conf.city.label, D(t) - from.walk * 60, D(t))] : [], tr = byTrain(conf.city.label, conf.via.label, t);
  if (b && home <= foot) { const st = conf.stops[b.w]; return fin(`b-${t.dep}-${b.dep}`, [...head, ...tr, ride('bus', conf.via.label, st.label, b), leg('walk', st.label, 'Home', A(b), home)]); }
  return foot < Infinity ? fin(`f-${t.dep}`, [...head, ...tr, leg('walk', conf.via.label, 'Home', A(t), foot)]) : null;
}).filter(Boolean).sort((a, b) => a.leave - b.leave);

// ways on foot have no delay of their own: they start when the ride before them ends, or end when the first ride starts
const onFoot = legs => legs.forEach((l, i) => { if (l.line) return; const d = l.t1 - l.t0, p = legs[i - 1], n = legs[i + 1]; if (p) { l.t0 = p.t1; l.t1 = l.t0 + d; } else if (n) { l.t1 = n.t0; l.t0 = l.t1 - d; } });
// Any other place (work): the service's own connections. st = the stop at home with its walk, dest = {name, walk}, back = the way home.
// viaWalk = {name, min}: the known way on foot from home to the station.
export const tripsAny = (json, st, dest, back, viaWalk) => (json.connections || []).flatMap(c => {
  const legs = [], sec = c.sections || [];
  for (const s of sec) {
    const a = s.departure, z = s.arrival; if (!a || !z || !a.departureTimestamp || !z.arrivalTimestamp) return [];
    const from = short(a.station), to = short(z.station);
    if (!s.journey) { if (z.arrivalTimestamp > a.departureTimestamp && from !== to) legs.push(leg('walk', from, to, a.departureTimestamp, z.arrivalTimestamp)); continue; }
    const dl = num(a.delay), kind = /^B/.test(s.journey.category || '') ? 'bus' : 'train';
    legs.push(ride(kind, from, to, {dep: a.departureTimestamp, arr: z.arrivalTimestamp, delay: dl, arrDelay: typeof z.delay === 'number' ? z.delay : dl, line: lineOf(s.journey), pl: kind === 'bus' ? '' : a.platform || '', live: (a.delay ?? null) !== null}));
  }
  const r0 = legs.find(l => l.line), r1 = [...legs].reverse().find(l => l.line); if (!r0) return [];
  onFoot(legs);
  const near = back ? dest : {name: 'Home', walk: st.walk}, far = back ? {name: 'Home', walk: st.walk} : dest;
  // a way on foot from or to the stop at home: the minutes between door and stop come on top
  const foot = l => (viaWalk && viaWalk.min && (back ? l.from : l.to) === viaWalk.name ? viaWalk.min * 60 : l.t1 - l.t0 + st.walk * 60);
  if (legs[0].kind === 'walk') { const w = legs[0]; w.from = near.name; if (!back) w.t0 = w.t1 - foot(w); } else legs.unshift(leg('walk', near.name, legs[0].from, legs[0].t0 - near.walk * 60, legs[0].t0));
  const l = legs[legs.length - 1];
  if (l.kind === 'walk') { l.to = far.name; if (back) l.t1 = l.t0 + foot(l); } else if (far.walk) legs.push(leg('walk', l.to, far.name, l.t1, l.t1 + far.walk * 60));
  return [fin(`x-${st.id}-${r0.plan0}-${r1.plan1}`, legs)];
});
// drops a way when another one leaves later (or at the same time) and arrives earlier (or at the same time)
export const best = trips => trips.filter((t, i) => !trips.some((o, j) => j !== i && works(o) && o.leave >= t.leave && o.end <= t.end && (o.leave > t.leave || o.end < t.end || j < i))).sort((a, b) => a.leave - b.leave);

// Where you are on a trip. wait = standing at a stop before leg i.
export const phase = (trip, now) => {
  if (now < trip.leave) return {i: -1, wait: true, next: trip.legs[0], until: trip.leave};
  for (let i = 0; i < trip.legs.length; i++) {
    const l = trip.legs[i];
    if (now < l.t0) return {i, wait: true, next: l, until: l.t0};
    if (now < l.t1) return {i, wait: false, leg: l, next: trip.legs[i + 1] || null, until: l.t1, f: (now - l.t0) / (l.t1 - l.t0)};
  }
  return {i: trip.legs.length, done: true, until: trip.end};
};
// shortest change on the trip in minutes, between two rides, also with a way on foot between them
export const tightest = trip => { let m = null; trip.legs.forEach((l, i) => { const n = trip.legs[i + 1]; if (n && n.kind !== 'walk' && trip.legs.slice(0, i + 1).some(x => x.line)) { const g = Math.floor((n.t0 - l.t1) / 60); if (m === null || g < m) m = g; } }); return m; };

export const works = trip => !(tightest(trip) < 0);

// New data for the trip you are on: new delays, and another train when the change no longer works.
// The service has no delay any more for a ride that is over: then the last known delay stays.
export const renew = (old, trips, now) => {
  const rides = t => t.legs.filter(l => l.line), r = rides(old), to = t => t.legs[t.legs.length - 1].to, same = (a, b) => !!a && !!b && a.plan0 === b.plan0 && a.line === b.line && a.from === b.from && a.to === b.to;
  const quiet = (o, l) => o.live && !l.live && now >= o.t0;
  const all = trips.filter(t => t.legs[0].from === old.legs[0].from && to(t) === to(old));      // the same way to the city only has the same id
  const can = t => { const y = rides(t); return t.walkOnly === old.walkOnly && same(y[0], r[0]) && r.every((o, i) => same(y[i], o) ? !quiet(o, y[i]) : now < o.t0 || (y[i - 1] && y[i - 1].t1 > o.t0)); };
  const n = all.find(t => t.id === old.id) || all.find(can) || old, pool = n === old ? trips.flatMap(rides) : [];
  const legs = n.legs.map(l => { if (!l.line) return {...l}; const o = r.find(x => same(x, l)), f = pool.find(x => same(x, l)) || l; return o && quiet(o, f) ? o : f; });
  onFoot(legs); return {...n, legs, leave: legs[0].t0, end: legs[legs.length - 1].t1};
};

// ---------- what counts now ----------
// go = before school, school, back = way home, eve = tomorrow is a school day, free = nothing today
export const situation = (conf, now, homeAt, items = []) => {
  const day = ymd(now), ls = planOn(conf, day, items), free = freeOn(conf, day);
  const o = (d, l) => ({day, on: d, ls: l, free, first: l.length ? at(d, l[0].a) : 0, last: l.length ? at(d, l[l.length - 1].b) : 0});
  if (ls.length) {
    const x = o(day, ls);
    if (now < x.first) return {mode: 'go', ...x};
    if (now < x.last) return {mode: 'school', ...x};
    if (now < Math.min(homeAt > x.last ? homeAt : x.last + 7200, x.last + 10800)) return {mode: 'back', ...x};
  }
  const nx = nextPlanDay(conf, day, items), soon = nx && daysTo(day, nx) === 1 && (ls.length || parts(now).h >= 12);
  return {mode: soon ? 'eve' : 'free', ...o(nx, nx ? planOn(conf, nx, items) : [])};
};
export const lessonNow = (ls, day, now) => {
  const i = ls.findIndex(l => now < at(day, l.b)); if (i < 0) return {};
  const l = ls[i], on = now >= at(day, l.a);
  return on ? {cur: l, next: ls[i + 1] || null} : {next: l, pause: true};
};

// ---------- quick entry ----------
const SUBWORDS = {ma: 'MA', math: 'MA', maths: 'MA', mathe: 'MA', mathematik: 'MA', en: 'EN', eng: 'EN', english: 'EN', englisch: 'EN', de: 'DE', german: 'DE', deutsch: 'DE', fr: 'FR', french: 'FR', franz: 'FR', 'französisch': 'FR',
  gp: 'GP', history: 'GP', geschichte: 'GP', politik: 'GP', wr: 'WR', wirtschaft: 'WR', recht: 'WR', economics: 'WR', nw: 'NW', science: 'NW', physik: 'NW', physics: 'NW', chemie: 'NW', chemistry: 'NW', biology: 'NW', bio: 'NW', idpa: 'IDPA'};
const EXAM = /^(exam|test|prüfung|pruefung|prüfig|quiz|klausur)$/, HW = /^(hw|homework|hausaufgaben?|ufzgi|aufgaben?)$/, WORK = /^(work|shift|arbeit|arbeiten|schicht)$/, TODO = /^(todo|to-do)$/, LINK = /^(by|until|due|on|bis|auf|am|für|for)$/;
const WDAY = {mon: 0, monday: 0, montag: 0, tue: 1, tues: 1, tuesday: 1, dienstag: 1, wed: 2, wednesday: 2, mittwoch: 2, thu: 3, thur: 3, thurs: 3, thursday: 3, donnerstag: 3, fri: 4, friday: 4, freitag: 4, sat: 5, saturday: 5, samstag: 5, sun: 6, sunday: 6, sonntag: 6};
const WSHORT = {mo: 0, di: 1, mi: 2, do: 3, fr: 4, sa: 5, so: 6};
const MONTH = /^(jan|feb|m[aä]r|apr|ma[iy]|jun|jul|aug|sep|o[ck]t|nov|de[cz])(uary|ruary|ch|il|e|y|ust|t|tember|ober|ember|uar|ruar|z|i)?\.?$/, MON3 = {'mär': 2, mai: 4, okt: 9, dez: 11};
const PART = /^(p|pp|page|s|seite|nr|no|ex|exercise|task|aufgabe|aufg|kap|kapitel|ch|chapter|unit|teil|part)\.?$/, HOURS = /^(\d{1,2})(?:[:.](\d\d))?[-–](\d{1,2})(?:[:.](\d\d))?$/;
const onDay = (today, wd) => addDays(today, ((wd - wday(today) + 6) % 7) + 1);
export const parseQuick = (text, conf, now) => {
  if (WORK.test((/^\s*(\S+)/.exec(text) || [])[1]?.toLowerCase())) text = text.replace(/(\d)\s*(?:[-–]|\bto\b|\bbis\b)\s*(?=\d)/gi, '$1-').replace(/(-\d\S*)\s*uhr\b/i, '$1');
  const today = ymd(now), raw = text.trim().split(/\s+/).filter(Boolean);
  let type = null, sub = null, due = null, t0 = null, t1 = null; const drop = new Set(), low = raw.map(w => w.toLowerCase().replace(/[,;:!]+$/, ''));
  const last = low.length - 1, known = w => SUBWORDS[w] || ((conf.tt ? conf.tt.days.flat() : []).some(l => l.sub.toLowerCase() === w) ? w.toUpperCase() : null);
  low.forEach((w, i) => {
    if (!type && EXAM.test(w)) { type = 'exam'; drop.add(i); }
    else if (!type && i === 0 && HW.test(w)) { type = 'hw'; drop.add(i); }
    else if (!type && i === 0 && TODO.test(w)) { type = 'todo'; drop.add(i); }
    else if (!type && i === 0 && (WORK.test(w) || w === String((conf.work && conf.work.label) || 'work').toLowerCase()) && (!/^(on|out|an|with|through)$/.test(low[1] || '') || low.some(x => HOURS.test(x)))) { type = 'work'; drop.add(i); }
  });
  if (type !== 'todo' && type !== 'work') low.forEach((w, i) => {      // the subject: first word, or beside "exam"
    if (sub || drop.has(i)) return; const s = known(w); if (!s) return;
    if (i === 0 || (i === 1 && (low[0] in WDAY || /^(today|heute|tomorrow|morgen)$/.test(low[0]))) || drop.has(i - 1) || drop.has(i + 1) || (type && w.length > 2)) { sub = s; drop.add(i); }
  });
  const setDue = (d, i, n = 1) => { due = d; for (let k = 0; k < n; k++) drop.add(i + k); if (i > 0 && /^(next|nächste[nrs]?|this|diese[nrs]?)$/.test(low[i - 1])) drop.add(--i); if (i > 0 && LINK.test(low[i - 1])) drop.add(i - 1); };
  // a day and a month: without a year the next one
  const setDate = (dd, mo, yy, i, n) => {
    const y = yy ? (+yy < 100 ? 2000 + +yy : +yy) : +today.slice(0, 4); let d = `${y}-${p2(mo)}-${p2(dd)}`;
    if (mo < 1 || mo > 12 || dd < 1 || dd > 31 || new Date(d + 'T12:00:00Z').getUTCDate() !== dd) return;
    if (!yy && d < today) d = `${y + 1}${d.slice(4)}`;
    setDue(d, i, n); if (i > 0 && (low[i - 1].replace(/\.$/, '') in WDAY || (low[i - 1].replace(/\.$/, '') in WSHORT && !drop.has(i - 1)))) { drop.add(i - 1); if (i > 1 && LINK.test(low[i - 2])) drop.add(i - 2); }
  };
  const month = w => MONTH.test(w || '') ? MON3[w.slice(0, 3)] ?? MON.findIndex(x => x.toLowerCase() === w.slice(0, 3).replace('ä', 'a')) : -1, dayNo = w => +((/^(\d{1,2})(?:\.|st|nd|rd|th)?$/.exec(w || '') || [])[1] || 0);
  // first the clear dates (12.1. or 12 jan or 2027-01-12), then the words, then 12.1 without a dot
  const clear = i => (LINK.test(low[i - 1] || '') && !(/^(for|für)$/.test(low[i - 1]) && i < last)) || low[i - 1] in WDAY;
  low.forEach((w, i) => {
    if (due || drop.has(i)) return; let m;
    if ((m = /^(\d{4})-(\d\d)-(\d\d)$/.exec(w))) setDate(+m[3], +m[2], m[1], i, 1);
    else if ((m = /^(\d{1,2})[./](\d{1,2})(\.?)(\d{4}|\d\d)?$/.exec(w)) && (m[3] || m[4] || clear(i))) setDate(+m[1], +m[2], m[4], i, 1);
    else if (dayNo(w) && month(low[i + 1]) >= 0) { const y = /^20\d\d$/.test(low[i + 2] || ''); setDate(dayNo(w), month(low[i + 1]) + 1, y && low[i + 2], i, y ? 3 : 2); }
    else if (month(w) >= 0 && dayNo(low[i + 1])) setDate(dayNo(low[i + 1]), month(w) + 1, null, i, 2);
  });
  low.forEach((x, i) => {
    if (due || drop.has(i)) return; const w = x.replace(/\.$/, '');
    if (w === 'übermorgen' || (w === 'day' && low[i + 1] === 'after' && low[i + 2] === 'tomorrow')) setDue(addDays(today, 2), i, w === 'day' ? 3 : 1);
    else if (w === 'today' || w === 'heute') setDue(today, i);
    else if (/^(tomorrow|tmr|tmrw|morgen)$/.test(w)) setDue(addDays(today, 1), i);
    else if (w in WDAY) setDue(onDay(today, WDAY[w]), i);
    else if (w in WSHORT && i > 0 && (LINK.test(low[i - 1]) || (i === last && low[i - 1] !== 'to') || type === 'work')) setDue(onDay(today, WSHORT[w]), i);
    else if (w === 'in' && /^\d+$/.test(low[i + 1] || '') && /^(days?|tagen?|weeks?|wochen?)$/.test(low[i + 2] || '')) setDue(addDays(today, +low[i + 1] * (/^w/.test(low[i + 2]) ? 7 : 1)), i, 3);
    else if (w === 'next' && low[i + 1] === 'week') setDue(onDay(today, 0), i, 2);
  });
  low.forEach((w, i) => { const m = /^(\d{1,2})[./](\d{1,2})$/.exec(w); if (m && !due && !drop.has(i) && (i === last || type === 'exam') && !PART.test(low[i - 1] || '')) setDate(+m[1], +m[2], null, i, 1); });
  if (type === 'work') low.forEach((w, i) => {
    const m = HOURS.exec(w); if (!m || drop.has(i) || +m[1] > 23 || +m[3] > 24) return;
    t0 = +m[1] * 60 + +(m[2] || 0); t1 = +m[3] * 60 + +(m[4] || 0); drop.add(i);
  });
  if (!type) type = sub ? 'hw' : 'todo';
  let guessed = false;
  if (!due && sub && (type === 'hw' || type === 'exam')) { due = nextLessonOf(conf, sub, today); guessed = !!due; }
  if (!due && type === 'work') due = today;
  return {type, sub, due: due || '', t0, t1, guessed, text: raw.filter((_, i) => !drop.has(i)).join(' ')};
};

// ---------- list ----------
export const sortItems = (items, today) => items.filter(x => !x.done).sort((a, b) => (a.due || '9999').localeCompare(b.due || '9999') || (a.type === 'exam' ? 0 : 1) - (b.type === 'exam' ? 0 : 1) || a.at - b.at);
