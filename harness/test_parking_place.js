// #park:<place> in an event or a stay: the drive goes to the parking place, and a
// second leg goes from there to the event. Specs: odd/tasks/parking-place.md.
process.env.TZ = 'Europe/London';
const assert = require('node:assert/strict');
const path = require('node:path');
const { createSandbox } = require('./mock_tasker');
const { runScript } = require('./runner');

const DATA = 'Tasker/Tesla/Data/';
const GEN = 'gen:1798441200:ab12';
const at = (h, m) => Date.UTC(2026, 11, 29, h, m || 0) / 1000; // a Tuesday
const HOME = '51.9,-2.1';

function run(name, now, files, locals, globals) {
  const { sandbox, store } = createSandbox({ files, nowMs: now * 1000, serialMode: true, locals,
    globals: Object.assign({ TDS_Active_Generation: GEN, Home_Coords: HOME, Departure_Buffer_Mins: '5', Arrival_Buffer_Mins: '5', Max_Walk_Meters: '8046' }, globals) });
  const p = path.resolve(__dirname, '..', name);
  sandbox.__currentScriptPath = p;
  runScript(p, sandbox, store);
  assert(!store.runError, JSON.stringify(store.runError));
  assert(!store.flashLog.some((l) => /_CRASH/.test(String(l))), store.flashLog.join('\n'));
  return store;
}

// Alpha, then Finaliser: the calendar event to the published event and base record.
function ingest(desc, cache, long) {
  const now = at(7);
  const files = { [DATA + 'Geocode_Cache.json']: JSON.stringify(cache) };
  const a = run('Alpha.js', now, files, { ce_title1: 'Visit', ce_event_id1: 'e1', ce_description1: desc, ce_location1: 'Office',
    ce_start_time1: String(at(9) * 1000), ce_end_time1: String(at(long ? 17 : 10) * 1000), ce_calendar1: 'Personal', ce_all_day1: 'false' }, { TIMEMS: String(now * 1000) });
  const f = run('Finaliser.js', now, a.files, { tds_temp_json: a.locals.tds_temp_json, raw_base_data: a.locals.raw_base_data });
  return { fetch: a.locals.locs_to_fetch, events: JSON.parse(f.locals.par1).events, base: f.files[DATA + 'TDS_Base_Geocodes.txt'] || '',
    log: f.flashLog.map(String).filter((l) => l.includes('PARKING_PLACE_UNRESOLVED')) };
}
const CACHE = { office: '51.94,-2.02', 'dy7 6hl': '51.947,-2.02' };

const OFFICE = '51.94,-2.02', PARK = '51.947,-2.02'; // 778 m apart
const SHOP = '51.92,-2.06', FAR_PARK = '51.96,-2.02'; // 2.2 km from the office
const SPEED = { WALK: 1.4, TRANSIT: 8, LIFT: 10, DRIVE: 13 };
function metres(a, b) {
  const p = a.split(',').map(Number), q = b.split(',').map(Number), rad = Math.PI / 180;
  const h = Math.sin((q[0] - p[0]) * rad / 2) ** 2 + Math.cos(p[0] * rad) * Math.cos(q[0] * rad) * Math.sin((q[1] - p[1]) * rad / 2) ** 2;
  return 6371e3 * 2 * Math.atan2(Math.sqrt(h), Math.sqrt(1 - h));
}
const secs = (a, b, mode) => Math.round(metres(a, b) / SPEED[mode]);
const visit = (o) => Object.assign({ id: 'v1_' + at(9).toString(36), title: 'Visit', desc: '', start: at(9), end: at(10), loc: 'office', coords: OFFICE, parkCoords: PARK }, o);
const stay = (from, to, park) => {
  const id = 's1_' + from.toString(36), f = { desc: '', loc: 'hotel', coords: OFFICE, deadline: to };
  if (park) f.parkCoords = park;
  return { base: [from, to, OFFICE, 'false', 'Hotel', 'hotel', id].concat(park ? [park] : []).join('~'),
    IN: Object.assign({ id: id + '_IN', title: 'Start: Hotel', start: from, end: from + 60 }, f),
    OUT: Object.assign({ id: id + '_OUT', title: 'End: Hotel', start: to - 60, end: to }, f) };
};
// One planning pass, as the planning task runs it: each block, then each row with its
// route. o: events, now, user, car, base, atBase, globals, overrides, factor (real route / estimate),
// walk (cached time from the parking place to the office).
function plan(o) {
  const user = o.user || HOME, car = o.car || user;
  let files = {
    [DATA + 'TDS_Run_Manifest.json']: JSON.stringify({ schemaVersion: 2, state: 'committed', activeGeneration: GEN, eventsPath: DATA + 'e.json', masterPath: DATA + 'e.json', itineraryPath: DATA + 'i.json' }),
    [DATA + 'e.json']: JSON.stringify(o.events), [DATA + 'i.json']: '[]', [DATA + 'TDS_Base_Geocodes.txt']: o.base || '',
    [DATA + 'TDS_Overrides.json']: JSON.stringify(o.overrides || {}),
    [DATA + 'TDS_Trip_State.json']: JSON.stringify({ schemaVersion: 1, revision: 0, trips: {}, stops: {}, manualSessions: {} })
  };
  if (o.walk) files[DATA + 'TDS_Route_Cache.json'] = JSON.stringify({ schemaVersion: 1, entries: { [[PARK, OFFICE, 'WALK', 'null', 0].join('~~')]: {
    originCell: PARK, destinationCell: OFFICE, mode: 'WALK', bucket: null, dayClass: 0, meanDurationSecs: o.walk, sampleCount: 1, m2: 0, distanceMiles: 1, createdAt: o.now - 60, updatedAt: o.now - 60, expiresAt: o.now + 86400 } } });
  const globals = Object.assign({ User_Loc: user, Car_Loc: car, User_At_Base: String(o.atBase !== undefined ? o.atBase : user === HOME), Current_Status: 'Idle', Car_Connected: 'false' }, o.globals);
  const rows = [];
  let legs = [], conflict = null, from = user, vtime = o.now;
  let locals = { idx: '1', virtual_loc: user, vcar_loc: car, virtual_time: String(o.now), tds_pass_id: 'p1' };
  for (let n = 0; n < 12; n++) {
    const s = run('Sandbox_Engine.js', o.now, files, locals, globals);
    const q = JSON.parse(s.locals.block_queue);
    files = s.files;
    if (q.stepConflict) { conflict = q.stepConflict; break; }
    q.rows.forEach((r) => {
      rows.push(r);
      const same = r.coords === from;
      const c = run('Compiler.js', o.now, files, { tds_pass_id: 'p1', virtual_time: String(vtime), virtual_loc: from,
        api_duration_secs: same ? '' : String(Math.round(secs(from, r.coords, r.mode) * (o.factor || 1))), api_distance_miles: same ? '' : '1',
        block_queue: JSON.stringify({ schemaVersion: 1, rows: [r], eof: false, skipIdxUntil: 0, stepConflict: null, notifications: [] }) }, globals);
      files = c.files; from = r.coords; vtime = r.departTime;
      if (/^\{/.test(c.locals.par1 || '')) {
        legs = JSON.parse(c.locals.par1).itinerary;
        files[DATA + 'i.json'] = JSON.stringify(legs);
      }
    });
    if (q.eof || (q.rows.length === 0 && q.skipIdxUntil > o.events.length)) break;
    locals = { idx: String(q.skipIdxUntil), tds_pass_id: 'p1' };
    ['tds_sim_next_idx', 'tds_sim_time', 'tds_sim_loc', 'tds_sim_car', 'tds_sim_at_base'].forEach((k) => { locals[k] = s.locals[k]; });
    locals.virtual_loc = locals.tds_sim_loc; locals.vcar_loc = locals.tds_sim_car; locals.virtual_time = locals.tds_sim_time;
  }
  return { rows, legs, conflict, trips: rows.map((r) => r.mode + ' ' + (NAMES[r.coords] || r.coords)) };
}
const NAMES = { [HOME]: 'home', [OFFICE]: 'office', [PARK]: 'park', [SHOP]: 'shop', [FAR_PARK]: 'far park' };
// The files that the dashboard and the menu read.
const show = (legs) => ({ [DATA + 'TDS_Run_Manifest.json']: JSON.stringify({ schemaVersion: 2, state: 'committed', activeGeneration: GEN, itineraryPath: DATA + 'i.json' }), [DATA + 'i.json']: JSON.stringify(legs) });
const leg = (p, start) => p.legs.find((l) => l.targetEventId.indexOf(start) === 0);

const tests = {
  'S1 the tag gives the event its parking place': () => {
    ['#park:DY7 6HL', 'Bring a pen\n#Park: DY7 6HL\nthen walk', '#park:DY7 6HL #arr:10', '<p>#park:DY7&nbsp;6HL</p>'].forEach((d) => {
      const r = ingest(d, CACHE);
      assert.equal(r.events[0].parkCoords, '51.947,-2.02', d);
      assert.equal(r.fetch, '');
    });
  },
  'S1 an unknown place is looked up, with the event place': () => assert.equal(ingest('#park:DY7 6HL', {}).fetch, 'Office^^DY7 6HL'),
  'S1 a stay keeps its parking place in the base record': () => {
    const r = ingest('#park:DY7 6HL', CACHE, true);
    assert.equal(r.base.split('~')[7], '51.947,-2.02');
    assert.deepEqual(r.events.map((e) => e.parkCoords), ['51.947,-2.02', '51.947,-2.02']);
  },
  'S2 a place with no coordinates is logged once, without its text': () => {
    const r = ingest('#park:DY7 6HL', { office: CACHE.office }, true);
    assert.equal(r.events[0].parkCoords, undefined);
    assert.equal(r.base.split('~')[7], '');
    assert.equal(r.log.length, 1);
    assert(!/dy7/i.test(r.log[0]));
  },
  'S11 without the tag the event and the base record do not change': () => {
    const r = ingest('no tag', CACHE, true);
    assert(!r.events.some((e) => 'park' in e || 'parkCoords' in e));
    assert.equal(r.base.split('~').length, 7);
  },
  'S3 S8 a drive goes to the parking place, then a walk, and the walk back before the drive home': () => {
    const p = plan({ events: [visit()], now: at(7) });
    assert.deepEqual(p.trips, ['DRIVE park', 'WALK office', 'WALK park', 'DRIVE home']);
    assert.deepEqual(p.rows.map((r) => r.rowType), ['PARKING', 'EVENT', 'RECOVERY', 'EOD_RETURN']);
    assert.equal(p.rows[0].evId, 'PRK_' + visit().id);
  },
  'S4 the user is at the event in time for the arrival buffer, also with a longer real route': () => {
    [1, 1.5].forEach((factor) => {
      // The real walk is known from the route cache, as after the first pass.
      const walkSecs = Math.round(secs(PARK, OFFICE, 'WALK') * factor);
      const p = plan({ events: [visit()], now: at(7), factor, walk: factor === 1 ? 0 : walkSecs });
      const drive = leg(p, 'PRK_'), walk = leg(p, 'v1_');
      assert.equal(walk.departUnix, drive.arriveUnix + 60, 'the walk follows the drive');
      assert.equal(walk.arriveUnix, at(8, 55), 'the walk ends at the arrival buffer');
      assert.equal(drive.bufferMins, 9999);
      assert.equal(walk.latenessMins, 0);
    });
  },
  'S4 the walk counts for the lateness question': () => {
    const drive = secs(HOME, PARK, 'DRIVE');
    const now = at(8, 55) - drive - 300; // enough for the drive, not for the walk
    assert.match(String(plan({ events: [visit()], now }).conflict), /late/);
    assert.equal(plan({ events: [visit({ parkCoords: undefined })], now }).conflict, null);
  },
  'S3 a parking place far from the event uses a lift': () =>
    assert.deepEqual(plan({ events: [visit({ parkCoords: FAR_PARK })], now: at(7) }).trips.slice(0, 2), ['DRIVE far park', 'LIFT office']),
  'S3 a leg that is not a drive ignores the tag': () => {
    const p = plan({ events: [visit({ desc: 'transit' })], now: at(7) });
    assert.equal(p.trips[0], 'TRANSIT office');
    assert.deepEqual(p.rows, plan({ events: [visit({ desc: 'transit', parkCoords: undefined })], now: at(7) }).rows);
  },
  'S7 with the car at the parking place, only the way to the event is planned': () => {
    [{}, { overrides: { schemaVersion: 2, eventOverrides: { [visit().id]: { mode: 'DRIVE' } } } }].forEach((extra) =>
      assert.equal(plan(Object.assign({ events: [visit()], now: at(8, 40), user: PARK }, extra)).trips[0], 'WALK office'));
    assert.equal(plan({ events: [visit({ parkCoords: FAR_PARK, desc: 'drive' })], now: at(8, 30), user: FAR_PARK }).trips[0], 'LIFT office');
  },
  'S3 the next drive starts at the parking place': () => {
    const next = { id: 'n1_' + at(12).toString(36), title: 'Shop', desc: '', start: at(12), end: at(13), loc: 'shop', coords: SHOP };
    assert.deepEqual(plan({ events: [visit(), next], now: at(7) }).trips, ['DRIVE park', 'WALK office', 'WALK park', 'DRIVE shop', 'DRIVE home']);
  },
  'S3 a #depart event leaves at its start': () => {
    const p = plan({ events: [visit({ desc: '#depart' })], now: at(7) });
    assert.equal(leg(p, 'PRK_').departUnix, at(9));
  },
  'S5 the first arrival at a stay and the return home use the parking place': () => {
    const h = stay(at(14), at(20), PARK);
    const p = plan({ events: [h.IN, h.OUT], base: h.base, now: at(12) });
    assert.deepEqual(p.trips.filter((t) => t !== 'WALK office').concat(p.trips.filter((t) => t === 'WALK office').slice(0, 1)), ['DRIVE park', 'WALK park', 'DRIVE home', 'WALK office']);
    assert.equal(leg(p, 'REC_').departUnix, at(20, 5));
  },
  'S5 a return in the evening goes to the parking place of the stay': () => {
    const h = stay(at(0) - 86400, at(12) + 86400, PARK);
    const shop = { id: 'n1_' + at(15).toString(36), title: 'Shop', desc: '', start: at(15), end: at(16), loc: 'shop', coords: SHOP };
    const p = plan({ events: [shop, h.OUT], base: h.base, now: at(12), user: OFFICE, car: PARK, atBase: true });
    assert.deepEqual(p.trips.slice(0, 4), ['WALK park', 'DRIVE shop', 'DRIVE park', 'WALK office']);
    assert.equal(p.rows[2].rowType, 'PARKING');
    assert.match(p.rows[3].evId, /^EOD_/);
    assert.equal(p.rows[2].evId, 'PRK_' + p.rows[3].evId);
    assert.equal(p.trips.filter((t) => t === 'DRIVE park').length, 1);
    // The way home starts at the end of the stay, on the next day.
    assert.equal(p.legs[p.legs.length - 1].targetTitle, 'Home');
    assert(p.legs[p.legs.length - 1].departUnix >= at(12) + 86400);
  },
  'S5 a break at the stay between two events uses its parking place': () => {
    const h = stay(at(0) - 86400, at(12) + 86400, PARK);
    const ev = (n, t) => ({ id: n + '_' + t.toString(36), title: n, desc: '', start: t, end: t + 1800, loc: 'shop', coords: SHOP });
    const p = plan({ events: [ev('a1', at(9)), ev('b1', at(14))], base: h.base, now: at(8), user: OFFICE, car: PARK, atBase: true });
    assert.deepEqual(p.trips.slice(0, 6), ['WALK park', 'DRIVE shop', 'DRIVE park', 'WALK office', 'WALK park', 'DRIVE shop']);
    assert.match(p.rows[3].evId, /^PIT_/);
    assert.equal(leg(p, 'b1_').arriveUnix <= at(13, 55), true);
  },
  'S6 a car at the parking place of the base makes no drive': () => {
    const h = stay(at(0) - 86400, at(12), PARK);
    const idle = plan({ events: [], base: h.base, now: at(8), user: OFFICE, car: PARK, atBase: true });
    // The only trip is the way home, when the stay ends.
    assert.deepEqual(idle.trips, ['WALK park', 'DRIVE home']);
    assert.equal(leg(idle, 'REC_').departUnix, at(12));
    // The user walks near the stay, and a walk to an event there comes back on foot.
    const cafe = { id: 'c1_' + at(9).toString(36), title: 'Cafe', desc: '', start: at(9), end: at(9, 30), loc: 'cafe', coords: '51.935,-2.02' };
    const p = plan({ events: [cafe], base: h.base, now: at(8), user: OFFICE, car: PARK, atBase: true });
    assert.deepEqual(p.trips, ['WALK 51.935,-2.02', 'WALK office']);
    // From farther away the car stays where it is.
    const far = plan({ events: [], base: h.base, now: at(8), user: SHOP, car: PARK, atBase: false });
    assert.deepEqual(far.trips, []);
  },
  'S6 a car at the parking place far from the stay makes no drive': () => {
    const h = stay(at(0) - 86400, at(12), FAR_PARK);
    const p = plan({ events: [], base: h.base, now: at(8), user: OFFICE, car: FAR_PARK, atBase: true });
    assert.deepEqual(p.trips, ['LIFT far park', 'DRIVE home']);
    assert.equal(leg(p, 'REC_').departUnix, at(12));
  },
  'S9 the car gets the parking place, and the walk after it sends nothing to the car': () => {
    const p = plan({ events: [visit()], now: at(8, 30) });
    const send = (legs, now, globals) => run('Dispatcher.js', now, { [DATA + 'Itin_Master.json']: JSON.stringify(legs) }, {}, Object.assign({ Current_Status: 'Idle', User_Loc: HOME, Car_Loc: HOME }, globals)).locals;
    const drive = send(p.legs, at(8, 30));
    assert.equal(drive.do_tesla_nav, 'true');
    assert.equal(drive.tds_next_coords, PARK);
    const walk = send(p.legs.slice(1, 2), at(8, 42), { User_Loc: PARK, Car_Loc: PARK });
    assert.equal(walk.do_tesla_nav, 'false');
    assert.equal(walk.do_tesla_hvac, 'false');
    assert.equal(walk.do_google_nav, 'true');
  },
  'S9 a return through a parking place has no fixed time': () => {
    const legs = ['PRK_EOD_FINAL_a', 'PRK_v1'].map((id) => ({ targetEventId: id, targetCoords: PARK, mode: 'DRIVE', departurePolicy: 'ASAP', departUnix: at(9), arriveUnix: at(9, 10), durationSecs: 600 }));
    const codes = (l) => run('Dispatcher.js', at(9), { [DATA + 'Itin_Master.json']: JSON.stringify([l]) }, {}, { Car_Connected: 'false', User_Loc: SHOP }).flashLog.join();
    assert.match(codes(legs[0]), /OPEN_ENDED_RETURN_SYNC/);
    assert.doesNotMatch(codes(legs[1]), /OPEN_ENDED_RETURN_SYNC/);
  },
  'S9 a drive to a parking place is not an event in the menu, and a parked car has no Drive Instead': () => {
    const options = (legs, g) => run('Menu_Options.js', at(8, 40), show(legs), {}, Object.assign({ User_Loc: SHOP, Car_Loc: SHOP, TDS_Return_Coords: HOME }, g)).locals.menu_options;
    assert.doesNotMatch(options(plan({ events: [visit()], now: at(8, 30) }).legs), /Drive|Pitstop/);
    const walk = plan({ events: [visit()], now: at(8, 40), user: PARK }).legs;
    assert.equal(walk[0].carParked, true);
    assert.doesNotMatch(options(walk, { User_Loc: PARK, Car_Loc: PARK }), /Drive/);
    const ui = run('Dashboard.js', at(8, 40), show(walk), {}, { User_Loc: PARK, Car_Loc: PARK, Current_Status: 'Idle' });
    assert.doesNotMatch(ui.globals.TDS_Dash_Buttons, /TDS_Drive/);
  },
  'S10 the dashboard shows the drive to the parking place and the walk to the event': () => {
    const text = run('Dashboard.js', at(7), show(plan({ events: [visit()], now: at(7) }).legs), {}, { User_Loc: HOME, Car_Loc: HOME }).locals.ui_sub;
    assert.match(text, /🚗 to Parking: Visit\n.*🚶 to Visit\n/);
    assert.doesNotMatch(text, /Late|Buf/);
  },
  'S10 the first trip of tomorrow shows both legs, and no part of the second trip': () => {
    const d = 86400, today = { targetEventId: 'x', targetTitle: 'Today', targetCoords: SHOP, mode: 'DRIVE', departUnix: at(9), arriveUnix: at(9, 10), durationSecs: 600 };
    const l = (id, title, mode, h) => ({ targetEventId: id, targetTitle: title, targetCoords: PARK, mode, departUnix: at(h) + d, arriveUnix: at(h, 10) + d, durationSecs: 600, bufferMins: 9999 });
    const text = run('Dashboard.js', at(8), show([today, l('PRK_a', 'Parking: A', 'DRIVE', 9), l('a', 'A', 'WALK', 10), l('PRK_b', 'Parking: B', 'DRIVE', 12), l('b', 'B', 'WALK', 13)]), {}, { User_Loc: HOME, Car_Loc: HOME }).locals.ui_sub;
    assert.match(text, /to Parking: A\n.*to A\n/);
    assert.doesNotMatch(text.split('\n').filter((x) => /^[•➡]/.test(x)).join(), /to (Parking: )?B/);
  },
  'S6 S10 the dashboard treats the car at the parking place as at the stay': () => {
    const h = stay(at(0) - 86400, at(12) + 86400, FAR_PARK), base = h.base.replace('~false~', '~true~');
    const ui = (b, legs) => run('Dashboard.js', at(8), Object.assign(show(legs || []), { [DATA + 'TDS_Base_Geocodes.txt']: b }), {}, { User_Loc: SHOP, Car_Loc: FAR_PARK, Max_Range: '300', Car_Battery: '50' });
    const labels = (s) => [1, 2, 3].map((n) => s.locals['ui_b' + n + '_l']).join();
    assert.match(labels(ui(base)), /🚆 Route Hotel/);
    assert.match(labels(ui(base.replace('~' + FAR_PARK, ''))), /🚗 Route Hotel/);
    const back = [{ targetEventId: 'PRK_EOD_a', targetTitle: 'Parking: Hotel', targetCoords: FAR_PARK, mode: 'DRIVE', departUnix: at(8), arriveUnix: at(8, 10), durationSecs: 600, distanceMiles: 5 }];
    assert.doesNotMatch(labels(ui(base, back)), /Route Hotel/);
    // The charger of the stay is at the parking place.
    const trip = [{ targetEventId: 'n1', targetTitle: 'Shop', targetCoords: SHOP, mode: 'DRIVE', departUnix: at(20), arriveUnix: at(20, 10), durationSecs: 600, distanceMiles: 5 }];
    assert(parseInt(ui(base, trip).locals.ui_batt_needed, 10) < parseInt(ui(h.base, trip).locals.ui_batt_needed, 10));
  },
  'S5 the manual route to the stay drives to its parking place': () => {
    const h = stay(at(0) - 86400, at(12), PARK);
    const back = (g, base) => JSON.parse(run('Return_to_Base.js', at(9), { [DATA + 'TDS_Base_Geocodes.txt']: base || h.base }, {}, Object.assign({ TDS_Return_Coords: OFFICE, TDS_Return_Mode: 'AUTO', TDS_Return_Name: 'Hotel', User_Loc: SHOP, Car_Loc: SHOP }, g)).locals.par2).commands[2].payload;
    assert.deepEqual([back().mode, back().targetCoords, back().durationSecs], ['DRIVE', PARK, secs(SHOP, PARK, 'DRIVE')]);
    assert.equal(back({}, stay(at(0) - 86400, at(12)).base).targetCoords, OFFICE);
    assert.equal(back({ TDS_Return_Coords: HOME }).targetCoords, HOME);
    assert.deepEqual([back({ Car_Loc: PARK }).mode, back({ Car_Loc: PARK }).targetCoords], ['LIFT', OFFICE]);
  },
  'S11 without the tag nothing changes': () => {
    const p = plan({ events: [visit({ parkCoords: undefined })], now: at(7) });
    assert.deepEqual(p.trips, ['DRIVE office', 'DRIVE home']);
  },
  'S11 without the tag a planned walk to the car keeps its time': () => {
    const h = stay(at(0) - 86400, at(12));
    const p = plan({ events: [h.OUT], now: at(7), user: OFFICE, car: PARK, base: h.base, atBase: true });
    assert.deepEqual(p.trips.slice(-2), ['WALK park', 'DRIVE home']);
    assert(p.legs[0].targetEventId.indexOf('REC_') === 0);
    assert(p.legs[0].departUnix >= at(12) - 60, 'leaves at ' + new Date(p.legs[0].departUnix * 1000).toISOString());
  },
  'S11 the walk to the car shows no lateness, and an event still does': () => {
    const text = (id) => run('Dashboard.js', at(8), show([{ targetEventId: id, targetTitle: 'Place', targetCoords: PARK, mode: 'WALK', departUnix: at(9), arriveUnix: at(9, 10), durationSecs: 600, latenessMins: 7 }]), {}, { User_Loc: OFFICE, Car_Loc: PARK }).locals.ui_sub;
    assert.match(text('v1'), /Late 7m/);
    assert.doesNotMatch(text('REC_v1'), /Late|Buf/);
  }
};
let failed = 0;
Object.keys(tests).forEach((n) => { try { tests[n](); console.log('PASS: ' + n); } catch (e) { failed++; console.log('FAIL: ' + n + ' - ' + e.message); } });
process.exit(failed ? 1 : 0);
