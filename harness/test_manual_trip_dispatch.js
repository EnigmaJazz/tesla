// MANUAL-13: Depart Now and Return to Base reach the vehicle through the real
// chain adapter -> router -> reducer -> Dispatcher. The planned order resumes
// when the manual trip completes or expires.
process.env.TZ = 'Europe/London';
const assert = require('node:assert/strict');
const path = require('node:path');
const { createSandbox } = require('./mock_tasker');
const { runScript } = require('./runner');

const DATA = 'Tasker/Tesla/Data/';
const GEN = 'gen:1700000000:ab12';
const now = 1700000000;
const HOUR = 3600;
const script = (n) => path.resolve(__dirname, '..', n);

const legs = [
  { targetEventId: 'dentist_a', targetTitle: 'Dentist', targetCoords: '51.915,-2.08', mode: 'DRIVE', planningDay: '2023-11-14', departUnix: now + 3 * HOUR, arriveUnix: now + 3 * HOUR + 600, durationSecs: 600 },
  { targetEventId: 'gym_b', targetTitle: 'Gym', targetCoords: '51.89,-2.13', mode: 'DRIVE', planningDay: '2023-11-14', departUnix: now + 6 * HOUR, arriveUnix: now + 6 * HOUR + 600, durationSecs: 600 }
];
const globals = { TDS_Active_Generation: GEN, User_Loc: '51.94,-2.02', Car_Loc: '51.94,-2.02', TDS_Return_Coords: '51.9,-2.1', TDS_Return_Mode: 'AUTO', TDS_Return_Name: 'Home' };

function world(state) {
  const files = {};
  files[DATA + 'TDS_Run_Manifest.json'] = JSON.stringify({ schemaVersion: 2, state: 'committed', activeGeneration: GEN, itineraryPath: DATA + 'Itin_Master.gen_1700000000_ab12.json' });
  files[DATA + 'Itin_Master.gen_1700000000_ab12.json'] = JSON.stringify(legs);
  files[DATA + 'TDS_Trip_State.json'] = JSON.stringify(Object.assign({ schemaVersion: 1, revision: 0, trips: {}, stops: {}, manualSessions: {} }, state));
  return files;
}
function run(name, files, at, locals) {
  const { sandbox, store } = createSandbox({ files, globals, locals: locals || {}, nowMs: at * 1000 });
  sandbox.__currentScriptPath = script(name);
  runScript(script(name), sandbox, store);
  assert(!store.runError, name + ': ' + JSON.stringify(store.runError));
  return store;
}
function act(adapter, files, at) {
  const a = run(adapter, files, at);
  return run('TDS_State_Command.js', a.files, at, { par1: a.locals.par1, par2: a.locals.par2 }).files;
}
const dispatch = (files, at) => run('Dispatcher.js', files, at).locals;
const stateOf = (files) => JSON.parse(files[DATA + 'TDS_Trip_State.json']);
function edit(files, fn) {
  const st = stateOf(files); fn(st);
  return Object.assign({}, files, { [DATA + 'TDS_Trip_State.json']: JSON.stringify(st) });
}

const tests = {
  'without a request the planned trip waits for its departure': () => {
    const l = dispatch(world(), now);
    assert.equal(l.itin_loc1, 'Dentist');
    assert.equal(l.do_tesla_nav, 'false');
  },
  'Depart Now starts the planned trip at once and keeps its planned time': () => {
    const files = act('Depart_Now.js', world(), now);
    const tr = stateOf(files).trips.dentist_a;
    assert.equal(tr.lifecycleState, 'IN_PROGRESS');
    assert.equal(tr.departUnix, legs[0].departUnix);
    assert.equal(tr.estimatedArrivalUnix, now + 600);
    const l = dispatch(files, now + 5);
    assert.equal(l.itin_loc1, 'Dentist');
    assert.equal(l.do_tesla_nav, 'true');
    assert.equal(l.do_tesla_hvac, 'true');
    assert.equal(l.tds_next_coords, legs[0].targetCoords);
    assert.equal(l.do_tesla_schedule, 'false');
  },
  'the route is still sent when the car connects later': () => {
    const files = act('Depart_Now.js', world(), now);
    assert.equal(dispatch(files, now + 900).do_tesla_nav, 'true');
  },
  'the planned order resumes after the arrival': () => {
    const files = edit(act('Depart_Now.js', world(), now), (s) => { s.trips.dentist_a.lifecycleState = 'ARRIVED'; s.trips.dentist_a.observedArrivalUnix = now + 700; });
    assert.equal(dispatch(files, now + 800).itin_loc1, 'Gym');
  },
  'Depart Now skips a completed first trip': () => {
    const files = act('Depart_Now.js', world({ trips: { dentist_a: { tripId: 'dentist_a', lifecycleState: 'ARRIVED', observedArrivalUnix: now - 60 } } }), now);
    assert.equal(stateOf(files).trips.gym_b.manualDeparture, true);
    assert.equal(stateOf(files).trips.dentist_a.manualDeparture, undefined);
  },
  'Return to Base has priority over the planned trip': () => {
    const files = act('Return_to_Base.js', world({ manualReturnCompleted: true }), now);
    assert.equal(stateOf(files).manualReturnCompleted, false, 'an earlier completion must not close this return');
    const l = dispatch(files, now + 5);
    assert.equal(l.itin_loc1, 'Return to Home');
    assert.equal(l.tds_next_coords, '51.9,-2.1');
    assert.equal(l.do_tesla_nav, 'true');
  },
  'a completed or expired return does not hold the plan': () => {
    const files = act('Return_to_Base.js', world(), now);
    const id = Object.keys(stateOf(files).trips)[0];
    assert.equal(dispatch(edit(files, (s) => { s.trips[id].lifecycleState = 'COMPLETED'; }), now + 60).itin_loc1, 'Dentist');
    const end = stateOf(files).trips[id].relevanceDeadlineUnix;
    assert.notEqual(dispatch(files, end).itin_loc1, 'Return to Home');
  },
  'the most recent request wins': () => {
    const files = act('Depart_Now.js', act('Return_to_Base.js', world(), now), now + 30);
    assert.equal(dispatch(files, now + 35).itin_loc1, 'Dentist');
  }
};
let failed = 0;
Object.keys(tests).forEach((n) => { try { tests[n](); console.log('PASS: ' + n); } catch (e) { failed++; console.log('FAIL: ' + n + ' - ' + e.message); } });
process.exit(failed ? 1 : 0);
