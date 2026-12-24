// Menu choice -> Appender -> router -> Override Handler -> Sandbox reader.
// Each choice must reach the exact row form that the planner reads.
process.env.TZ = 'UTC';

const assert = require('node:assert/strict');
const path = require('node:path');
const { createSandbox } = require('./mock_tasker');
const { runScript } = require('./runner');

const ROOT = path.join(__dirname, '..');
const DATA = 'Tasker/Tesla/Data/';
const OVR = DATA + 'TDS_Overrides.json';
const nowSec = 1782000000;
const HOUR = 3600;
const HOME = '51.9,-2.1';
const id = (core, start) => core + '_' + start.toString(36);

let failures = 0;
function test(name, fn) {
  try { fn(); console.log('  ok: ' + name); }
  catch (e) { failures++; console.log('  FAIL: ' + name + ' :: ' + e.message); }
}

function choose(choice, files) {
  const { sandbox, store } = createSandbox({
    serialMode: true, nowMs: nowSec * 1000, files: Object.assign({}, files || {}),
    locals: { final_return: choice, par1: '{"menu":{}}' }, globals: {}
  });
  runScript(path.join(ROOT, 'Appender.js'), sandbox, store);
  assert(!store.runError, JSON.stringify(store.runError));
  if (store.locals.par1 !== 'APPEND_OVERRIDE') return { store: store, ovr: null };
  // Each JavaScriptlet action has its own scope on the device, so the router
  // and the handler run in a second sandbox.
  const next = createSandbox({ serialMode: true, nowMs: nowSec * 1000, files: store.files, locals: store.locals });
  const rv = next.sandbox.stateCommand(store.locals.par1, JSON.parse(store.locals.par2));
  assert(!next.store.runError, JSON.stringify(next.store.runError));
  assert(next.store.files[OVR], 'nothing was written: ' + rv + ' ' + next.store.flashLog.join('\n'));
  return { store: next.store, ovr: JSON.parse(next.store.files[OVR]) };
}

function plan(master, files, extra) {
  const o = extra || {};
  const { sandbox, store } = createSandbox({
    serialMode: true, nowMs: nowSec * 1000,
    files: Object.assign({
      [DATA + 'TDS_Master.json']: JSON.stringify(master),
      [DATA + 'TDS_Base_Geocodes.txt']: [nowSec - HOUR, nowSec + 30 * 24 * HOUR, HOME, 'false', 'Home', '', 'home_base'].join('~')
    }, files || {}),
    locals: Object.assign({ idx: '1', virtual_loc: HOME, vcar_loc: HOME, virtual_time: String(nowSec) }, o.locals),
    globals: Object.assign({
      User_Loc: HOME, Home_Coords: HOME, User_At_Base: 'true', Current_Status: 'Idle', Base_Arrival_Unix: String(nowSec),
      Arrival_Buffer_Mins: '5', Departure_Buffer_Mins: '5', Max_Walk_Meters: '8046', Daily_Walk_Meters: '0', Live_Traffic_Threshold: '7200'
    }, o.globals)
  });
  runScript(path.join(ROOT, 'Sandbox_Engine.js'), sandbox, store);
  assert(!store.runError, JSON.stringify(store.runError));
  assert(!store.flashLog.some((f) => String(f).indexOf('SANDBOX_CRASH') !== -1), 'sandbox crashed: ' + store.flashLog.join('\n'));
  return { env: JSON.parse(store.locals.block_queue), store: store };
}

const A = { id: id('meet', nowSec + 2 * HOUR), title: 'Meeting', desc: '', start: nowSec + 2 * HOUR, end: nowSec + 4 * HOUR, coords: '51.95,-2.0', loc: 'a' };
const B = { id: id('dentist', nowSec + 6 * HOUR), title: 'Dentist', desc: '', start: nowSec + 6 * HOUR, end: nowSec + 7 * HOUR, coords: '52.0,-1.9', loc: 'b' };

test('trim keeps the chosen end time and shortens the event', function () {
  const end = nowSec + 3 * HOUR;
  const r = choose('TRIM_EVENT|' + A.id + '~' + end);
  assert.equal(r.ovr.Trimmed_Events, A.id + '~' + end);
  const before = plan([A, B]).env.rows.find((x) => x.evId === A.id).departTime;
  const after = plan([A, B], { [OVR]: JSON.stringify(r.ovr) }).env.rows.find((x) => x.evId === A.id).departTime;
  assert.equal(before - after, HOUR);
});

test('drive chain keeps its last event and forces the mode for the whole chain', function () {
  const r = choose('DRIVE_CHAIN|' + A.id + '~' + B.id + '|1,1^2,2');
  assert.equal(r.ovr.Forced_Drive_Chains, A.id + '~' + B.id);
  const other = choose('LIFT|' + A.id, { [OVR]: JSON.stringify(r.ovr) }).ovr;
  assert.equal(other.Forced_Drive_Chains, '');
  assert.equal(other.eventOverrides[A.id].chainEndId, null);
  const near = Object.assign({}, A, { coords: '51.905,-2.1' });
  const rows = plan([near], { [OVR]: JSON.stringify(choose('DRIVE_CHAIN|' + A.id + '~' + A.id).ovr) }).env.rows;
  assert.equal(rows.find((x) => x.evId === A.id).mode, 'DRIVE');
});

test('lateness choice keeps fixed and shifted apart', function () {
  assert.equal(choose('IGNORELATENESS|' + A.id + '~fixed|1,1^2,2').ovr.Ignored_Lateness, A.id + '~fixed');
  assert.equal(choose('IGNORELATENESS|' + A.id + '~shifted|1,1^2,2').ovr.Ignored_Lateness, A.id + '~shifted');
  assert.equal(choose('FORCE_PITSTOP|' + A.id).ovr.Ignored_Lateness, A.id);
});

test('legacy rows with details migrate to exact ids', function () {
  const legacy = JSON.stringify({ Trimmed_Events: A.id + '~' + (nowSec + HOUR), Ignored_Lateness: B.id + '~fixed' });
  const r = choose('LIFT|' + A.id, { [OVR]: legacy });
  assert.deepEqual(Object.keys(r.ovr.eventOverrides).sort(), [A.id, B.id].sort());
  assert.equal(r.ovr.Trimmed_Events, A.id + '~' + (nowSec + HOUR));
  assert.equal(r.ovr.Ignored_Lateness, B.id + '~fixed');
});

test('a choice without its detail stages nothing', function () {
  assert.equal(choose('TRIM_EVENT|' + A.id).ovr, null);
  assert.equal(choose('DRIVE_CHAIN|' + A.id).ovr, null);
  assert.equal(choose('HALT_ENGINE').ovr, null);
});

test('base event ids (_IN / _OUT) are accepted and planned', function () {
  const inId = A.id + '_IN';
  assert.equal(choose('SKIP_EVENT|' + inId).ovr.Skipped_Events, inId);
  const r = plan([Object.assign({}, A, { id: inId, deadline: A.end })]);
  assert(r.env.rows.some((x) => x.evId === inId), 'the arrival leg must be planned');
});

test('wait-for-open choice clears the drop-in paradox', function () {
  const at = (h, m) => Math.floor(Date.UTC(2026, 5, 21, h, m) / 1000);
  // nowSec is 2026-06-21T00:00Z. The drop-in opens at 10:00, the next event starts at 10:20.
  const drop = { id: id('shop', at(10, 0)), title: 'Shop', desc: '#dropin #open:10:00', isDropin: true, isEssential: true, duration: 1800, start: at(10, 0), end: at(11, 0), coords: '51.93,-2.05', loc: 's' };
  const next = { id: id('exam', at(10, 20)), title: 'Exam', desc: '', start: at(10, 20), end: at(12, 0), coords: '51.95,-2.0', loc: 'e' };
  const conflicted = plan([drop, next]).env;
  const menu = JSON.parse(conflicted.stepConflict).menu;
  assert(/Paradox/.test(menu.title), menu.title);
  assert.equal(conflicted.eof, true, 'a conflict must end the block loop');
  const ovr = choose(menu.s[1]).ovr;
  assert.equal(ovr.Ignored_Paradoxes, drop.id);
  const after = plan([drop, next], { [OVR]: JSON.stringify(ovr) }).env;
  assert(!after.stepConflict || !/Paradox/.test(JSON.parse(after.stepConflict).menu.title), 'the paradox must not return');
});

test('a learned default sets the leg mode, with one row', function () {
  const soon = Object.assign({}, A, { id: id('meet', nowSec + 600), start: nowSec + 600, end: nowSec + HOUR, coords: '51.91,-2.1' });
  const probe = plan([soon], null, { globals: { Default_Mode: 'WALK' } }).env;
  assert(probe.stepConflict, 'the walk must be late');
  const prefs = { schemaVersion: 2, seriesPreferences: { meet: { [HOME + '^' + soon.coords]: { defaults: { LIFT: true }, history: {} } } } };
  const env = plan([soon], { [DATA + 'TDS_Routine_Preferences.json']: JSON.stringify(prefs) }).env;
  assert.equal(env.stepConflict, null);
  const rows = env.rows.filter((x) => x.evId === soon.id);
  assert.equal(rows.length, 1);
  assert.equal(rows[0].mode, 'LIFT');
  assert.equal(env.notifications.filter((n) => /^Auto-Routed/.test(n)).length, 1);
});

test('common words do not force a mode', function () {
  const near = (title, desc) => { const env = plan([Object.assign({}, A, { title: title, desc: desc, coords: '51.905,-2.1' })]).env; const row = env.rows.find((x) => x.evId === A.id); assert(row, title + ': ' + JSON.stringify(env)); return row.mode; };
  assert.equal(near('Weightlifting', ''), 'WALK');
  assert.equal(near('Class', 'https://drive.google.com/x and drive.google.com/y'), 'WALK');
  assert.equal(near('Class', '#drive'), 'DRIVE');
});

test('the second block starts where the first block ended', function () {
  const first = plan([A, B]);
  assert.equal(first.env.eof, false);
  const carry = {};
  Object.keys(first.store.locals).filter((k) => k.indexOf('tds_sim_') === 0).forEach((k) => { carry[k] = first.store.locals[k]; });
  assert.equal(carry.tds_sim_next_idx, String(first.env.skipIdxUntil));
  const C = { id: id('lunch', nowSec + 9 * HOUR), title: 'Lunch', desc: '', start: nowSec + 9 * HOUR, end: nowSec + 10 * HOUR, coords: '51.96,-2.0', loc: 'c' };
  const locals = Object.assign({ idx: '2' }, carry, { tds_sim_next_idx: '2', tds_sim_loc: A.coords, tds_sim_car: A.coords, tds_sim_time: String(A.end), tds_sim_at_base: 'false' });
  const second = plan([A, C], null, { locals: locals });
  const stop = second.env.rows[0];
  assert(stop, 'a row is expected');
  assert.equal(stop.originSource, 'CONFIRMED_LAST_DESTINATION');
  assert(stop.apiTimeUnix >= A.end, 'the block must not restart at the live time');
});

test('a known away state outranks the last leg of the previous plan', function () {
  const old = JSON.stringify([{ tripId: 'eod', targetEventId: 'eod', mode: 'EOD_RETURN', pitstopState: 'end_of_day', departUnix: nowSec - 2 * HOUR, arriveUnix: nowSec - HOUR }]);
  const origin = (atBase) => plan([A], { [DATA + 'Itin_Master.json']: old }, {
    locals: { virtual_loc: '51.93,-2.05', vcar_loc: '51.93,-2.05' }, globals: { User_At_Base: atBase, User_Loc: '51.93,-2.05' }
  }).env.rows[0].originSource;
  assert.notEqual(origin('false'), 'OVERNIGHT_BASE_RESET');
  assert.equal(origin(''), 'OVERNIGHT_BASE_RESET');
});

if (failures) { console.log('FAIL: menu-overrides — ' + failures); process.exit(1); }
console.log('PASS: menu-overrides');
