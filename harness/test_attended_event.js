// The user was at an event, left early and is at home: the plan must not send the
// user back. The same applies when the event ends before the user can arrive.
process.env.TZ = 'Europe/London';
const assert = require('node:assert/strict');
const path = require('node:path');
const { createSandbox } = require('./mock_tasker');
const { runScript } = require('./runner');

const DATA = 'Tasker/Tesla/Data/';
const GEN = 'gen:1798286400:ab12';
const HOME = '51.9,-2.1';
const VENUE = '51.915,-2.08';
const FAR = '52.45,-1.9';
const at = (h, m, d) => Date.UTC(2026, 11, d || 26, h, m || 0) / 1000;
const failures = [];
function test(name, fn) {
  try { fn(); console.log('  ok: ' + name); } catch (e) { failures.push(name); console.log('  FAIL: ' + name + ' :: ' + e.message); }
}
const plain = (s, e, coords) => [{ id: 'd_' + s.toString(36), title: 'Party', desc: '', start: s, end: e, loc: 'venue', coords: coords || VENUE }];
const stay = (s, e, coords) => {
  const id = 'd_' + s.toString(36), c = coords || VENUE;
  return [{ id: id + '_IN', title: 'Start: Party', desc: '', start: s, end: s + 60, deadline: e, loc: 'venue', coords: c },
    { id: id + '_OUT', title: 'End: Party', desc: '', start: e - 60, end: e, deadline: e, loc: 'venue', coords: c }];
};
const base = (s, e, coords) => s + '~' + e + '~' + (coords || VENUE) + '~false~Party~venue~d_' + s.toString(36);

function run(script, files, locals, globals, now) {
  const p = path.resolve(__dirname, '..', script);
  const { sandbox, store } = createSandbox({ files, serialMode: true, nowMs: now * 1000, locals,
    globals: Object.assign({ TDS_Active_Generation: GEN, Home_Coords: HOME, User_Loc: HOME, Car_Loc: HOME, User_At_Base: 'true', TDS_Previous_Loc: HOME }, globals) });
  sandbox.__currentScriptPath = p;
  runScript(p, sandbox, store);
  assert(!store.runError, JSON.stringify(store.runError));
  return store;
}
function world(events, arrivals, done) {
  const trips = {}, completedDropins = {};
  Object.keys(arrivals || {}).forEach((k) => { trips[k] = { tripId: k, lifecycleState: 'COMPLETED', observedArrivalUnix: arrivals[k] }; });
  (done || []).forEach((k) => { completedDropins[k] = { dropinId: k, completedUnix: at(13) }; });
  return {
    [DATA + 'TDS_Run_Manifest.json']: JSON.stringify({ schemaVersion: 2, state: 'committed', activeGeneration: GEN, eventsPath: DATA + 'e.json', masterPath: DATA + 'e.json', itineraryPath: DATA + 'i.json' }),
    [DATA + 'e.json']: JSON.stringify(events), [DATA + 'i.json']: '[]',
    [DATA + 'TDS_Trip_State.json']: JSON.stringify({ schemaVersion: 1, revision: 0, trips, completedDropins, stops: {}, manualSessions: {} })
  };
}
// Finaliser: the ids that stay in the plan, the staged commands and the base file.
function finalise(events, now, o) {
  o = o || {};
  const store = run('Finaliser.js', world(events, o.arrivals, o.done), { tds_temp_json: JSON.stringify(events), raw_base_data: o.base || '' }, { User_Loc: o.loc || HOME }, now);
  return { ids: JSON.parse(store.locals.par1).master.map((e) => e.id), obs: JSON.parse(store.locals.tds_obs_batch_par2 || '[]'), base: store.files[DATA + 'TDS_Base_Geocodes.txt'] || '' };
}

test('a visited event is complete when the user is at home', () => {
  const ev = plain(at(13), at(17));
  const r = finalise(ev, at(15), { arrivals: { [ev[0].id]: at(12, 50) } });
  assert.deepEqual(r.ids, []);
  assert.deepEqual(r.obs.map((c) => c.command + ' ' + c.payload.dropinId), ['COMPLETE_DROPIN ' + ev[0].id]);
});
test('a visited stay is complete, and is not a base to return to', () => {
  const ev = stay(at(13), at(17));
  const r = finalise(ev, at(15), { arrivals: { [ev[0].id]: at(12, 50) }, base: base(at(13), at(17)) });
  assert.deepEqual(r.ids, []);
  assert.equal(r.base.indexOf(VENUE), -1, 'base file: ' + r.base);
});
test('an event that the user did not visit stays', () => {
  const ev = plain(at(13), at(17));
  assert.equal(finalise(ev, at(15)).ids.length, 1);
});
test('a visit to the same place hours earlier is not attendance', () => {
  const ev = plain(at(13), at(17));
  assert.equal(finalise(ev, at(13, 10), { arrivals: { [ev[0].id]: at(11, 10) } }).ids.length, 1);
});
test('the arrival for the event replaces an earlier visit', () => {
  const ev = plain(at(13), at(17));
  const r = finalise(ev, at(13, 10), { arrivals: { [ev[0].id]: at(11, 10) }, loc: VENUE });
  assert.deepEqual(r.obs.map((c) => c.command), ['OBSERVE_ARRIVAL']);
});
test('the event stays while the user is somewhere else, not at home', () => {
  const ev = plain(at(13), at(17));
  assert.equal(finalise(ev, at(15), { arrivals: { [ev[0].id]: at(12, 50) }, loc: '51.95,-2.0' }).ids.length, 1);
});
test('a hotel for the night stays after a short trip home', () => {
  const ev = stay(at(15), at(11, 0, 27));
  const r = finalise(ev, at(18), { arrivals: { [ev[0].id]: at(15) }, base: base(at(15), at(11, 0, 27)) });
  assert.deepEqual(r.ids, [ev[1].id]);
  assert.notEqual(r.base.indexOf(VENUE), -1);
});

function plan(events, now, userLoc, files, globals) {
  const store = run('Sandbox_Engine.js', Object.assign(world(events), files), { idx: '1', virtual_loc: userLoc, vcar_loc: userLoc, virtual_time: String(now), tds_pass_id: 'p1' },
    Object.assign({ User_Loc: userLoc, Car_Loc: userLoc, Current_Status: 'Updating' }, globals), now);
  return JSON.parse(store.locals.block_queue);
}
test('no short walk to a stay when the user parked close to it', () => {
  const near = '51.9156,-2.08'; // 67 m
  const q = plan(stay(at(13), at(17)), at(14), near, { [DATA + 'TDS_Base_Geocodes.txt']: base(at(13), at(17)) }, { User_At_Base: 'false' });
  assert.deepEqual(q.rows.filter((r) => r.title === 'Party').map((r) => r.coords), [near]);
});
test('no trip from home to an event that ends before the arrival', () => {
  assert.deepEqual(plan(plain(at(13), at(16), FAR), at(15, 45), HOME).rows, []);
  const q = plan(stay(at(13), at(16), FAR), at(15, 45), HOME, { [DATA + 'TDS_Base_Geocodes.txt']: base(at(13), at(16), FAR) });
  assert.deepEqual(q.rows, []);
  assert.equal(q.stepConflict, null);
});
test('#essential and a short pick-up keep the trip or the question', () => {
  const kept = (q) => q.rows.length > 0 || q.stepConflict !== null;
  const ess = plain(at(13), at(16), FAR); ess[0].desc = '#essential';
  assert(kept(plan(ess, at(15, 45), HOME)));
  assert(kept(plan(plain(at(15, 30), at(16), FAR), at(15, 45), HOME)));
});
if (failures.length) { console.error(failures.length + ' FAILED'); process.exit(1); }
console.log('PASS: attended event');
