// A drop-in on the way from home to work: Sandbox_Engine plans it, then Compiler gets
// the real routes. The user leaves in time for work, and not before the shop opens.
process.env.TZ = 'Europe/London';
const assert = require('node:assert/strict');
const path = require('node:path');
const { createSandbox, makeEnvelope } = require('./mock_tasker');
const { runScript } = require('./runner');
const ROOT = path.resolve(__dirname, '..');
const DATA = 'Tasker/Tesla/Data/', GEN = 'gen:1798207200:ab12';
const at = (d, h, m) => Date.UTC(2026, 11, d, h, m || 0) / 1000;
const HOME = '51.9,-2.1', OFFICE = '51.94,-2.02', SHOP = '51.915,-2.08';
const GLOBALS = { TDS_Active_Generation: GEN, Home_Coords: HOME, User_Loc: HOME, Car_Loc: HOME, User_At_Base: 'true', Car_Connected: 'false',
  Current_Status: 'Idle', Departure_Buffer_Mins: '5', Arrival_Buffer_Mins: '5', Max_Walk_Meters: '8046' };

function run(name, files, now, locals) {
  const { sandbox, store } = createSandbox({ files, nowMs: now * 1000, globals: GLOBALS, locals, serialMode: true });
  sandbox.__currentScriptPath = path.join(ROOT, name);
  runScript(path.join(ROOT, name), sandbox, store);
  assert(!store.runError, JSON.stringify(store.runError));
  return store;
}
// o: desc, toShop and toWork in minutes, now, noWork, cached (minutes from the shop to work)
function plan(o) {
  const now = o.now || at(28, 23);
  const drop = { id: 'd1_' + at(29, 8).toString(36), title: 'Drop #dropin', desc: o.desc, start: at(29, 8), end: at(29, 8, 15), duration: 900, isDropin: true, deadline: at(29, 23), loc: 'shop', coords: SHOP };
  const work = { id: 'w1_' + at(29, 9).toString(36) + '_IN', title: 'Start: Work', desc: '', start: at(29, 9), end: at(29, 9, 1), deadline: at(29, 17), loc: 'office', coords: OFFICE };
  const events = JSON.stringify(o.noWork ? [drop] : [drop, work]);
  const files = {
    [DATA + 'TDS_Run_Manifest.json']: JSON.stringify({ schemaVersion: 2, state: 'committed', activeGeneration: GEN, eventsPath: DATA + 'e.json', masterPath: DATA + 'm.json', itineraryPath: DATA + 'i.json' }),
    [DATA + 'e.json']: events, [DATA + 'm.json']: events, [DATA + 'i.json']: '[]', [DATA + 'TDS_Overrides.json']: '{}',
    [DATA + 'TDS_Trip_State.json']: JSON.stringify({ schemaVersion: 1, revision: 0, trips: {}, stops: {}, manualSessions: {} })
  };
  if (o.cached) {
    const target = at(29, 9);
    const key = SHOP + '~~' + OFFICE + '~~DRIVE~~540~~0';
    files[DATA + 'TDS_Route_Cache.json'] = JSON.stringify({ schemaVersion: 1, updatedAt: now, entries: { [key]: { originCell: SHOP, destinationCell: OFFICE, mode: 'DRIVE', dayClass: 0, bucket: 540,
      meanDurationSecs: o.cached * 60, sampleCount: 1, m2: 0, distanceMiles: 8, createdAt: now, updatedAt: now, expiresAt: target + 900000 } } });
  }
  const s = run('Sandbox_Engine.js', files, now, { idx: '1', virtual_loc: HOME, vcar_loc: HOME, virtual_time: String(now), tds_pass_id: 'p1' });
  const queue = JSON.parse(s.locals.block_queue);
  if (o.rowsOnly) return queue;
  let f = s.files, from = HOME, out = null;
  queue.rows.slice(0, 2).forEach((r) => {
    const c = run('Compiler.js', f, now, { block_queue: makeEnvelope([r], { eof: false, skipIdxUntil: 1 }), virtual_time: String(now), virtual_loc: from, tds_pass_id: 'p1',
      api_duration_secs: String((r.coords === SHOP ? o.toShop : o.toWork) * 60), api_distance_miles: '8' });
    f = c.files; from = r.coords;
    if (/^\{/.test(c.locals.par1 || '')) out = JSON.parse(c.locals.par1).itinerary;
  });
  return out.map((l) => [l.departUnix, l.arriveUnix]);
}
const OPEN = '#open:8:00';
const tests = {
  'a real route longer than the estimate moves the departure earlier': () =>
    assert.deepEqual(plan({ desc: OPEN, toShop: 15, toWork: 25 }), [[at(29, 8), at(29, 8, 15)], [at(29, 8, 30), at(29, 8, 55)]]),
  'the user leaves home before 8 to be there when it opens': () =>
    assert.deepEqual(plan({ desc: OPEN, toShop: 15, toWork: 40 }), [[at(29, 7, 45), at(29, 8)], [at(29, 8, 15), at(29, 8, 55)]]),
  'the user does not arrive before it opens, also when work is then late': () =>
    assert.deepEqual(plan({ desc: OPEN, toShop: 15, toWork: 60 })[0], [at(29, 7, 45), at(29, 8)]),
  'a sync at home on the same morning keeps the time': () =>
    [at(29, 4), at(29, 7)].forEach((now) => assert.equal(plan({ desc: OPEN, toShop: 15, toWork: 40, now })[0][0], at(29, 7, 45))),
  'a sync after the best time leaves at once': () =>
    assert.equal(plan({ desc: OPEN, toShop: 15, toWork: 40, now: at(29, 7, 50) })[0][0], at(29, 7, 50)),
  'the stop ends before the shop closes': () =>
    assert.equal(plan({ desc: '#open:7:00 #close:8:00', toShop: 15, toWork: 10 })[0][0], at(29, 7, 30)),
  'without a later event, the user does not leave before it opens': () =>
    assert.equal(plan({ desc: OPEN, toShop: 15, noWork: true, now: at(29, 6) })[0][1] >= at(29, 8), true),
  'a known route that fits gives an earlier plan and no question': () => {
    const q = plan({ desc: OPEN, cached: 30, rowsOnly: true });
    assert.equal(q.stepConflict, null);
    assert.equal(q.rows[0].departurePolicy, 'JIT');
    assert(q.rows[0].apiTimeUnix < at(29, 8, 5), 'uses the known route');
  },
  'a known route that makes work late asks the user': () =>
    assert.match(String(plan({ desc: OPEN, cached: 60, rowsOnly: true }).stepConflict), /Paradox/)
};
let failed = 0;
Object.keys(tests).forEach((n) => { try { tests[n](); console.log('PASS: ' + n); } catch (e) { failed++; console.log('FAIL: ' + n + ' - ' + e.message); } });
process.exit(failed ? 1 : 0);
