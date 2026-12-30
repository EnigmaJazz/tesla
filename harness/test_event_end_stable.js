// While the user is at an event, the planned trip home must not move later at each
// sync. An accepted late start moves the end once, counted from the arrival.
process.env.TZ = 'Europe/London';
const assert = require('node:assert/strict');
const path = require('node:path');
const { createSandbox } = require('./mock_tasker');
const { runScript } = require('./runner');

const DATA = 'Tasker/Tesla/Data/';
const GEN = 'gen:1798286400:ab12';
const VENUE = '51.915,-2.08';
const MIN = 60;
const at = (h, m) => Date.UTC(2026, 11, 26, h, m || 0) / 1000;
const id = 'd_' + at(13).toString(36);
const event = { id, title: 'Party', desc: '', start: at(13), end: at(15), loc: 'venue', coords: VENUE };

function plan(now, arrival, mode, loc, defaults) {
  const here = loc || VENUE;
  const files = {
    [DATA + 'TDS_Run_Manifest.json']: JSON.stringify({ schemaVersion: 2, state: 'committed', activeGeneration: GEN, eventsPath: DATA + 'e.json', masterPath: DATA + 'e.json', itineraryPath: DATA + 'i.json' }),
    [DATA + 'e.json']: JSON.stringify([event]), [DATA + 'i.json']: '[]',
    [DATA + 'TDS_Trip_State.json']: JSON.stringify({ schemaVersion: 1, revision: 0, trips: arrival === null ? {} : { [id]: { tripId: id, lifecycleState: 'COMPLETED', observedArrivalUnix: arrival } }, stops: {}, manualSessions: {} })
  };
  if (mode) files[DATA + 'TDS_Overrides.json'] = JSON.stringify({ schemaVersion: 1, eventOverrides: { [id]: { ignoreLateness: true, latenessMode: mode } } });
  if (defaults) files[DATA + 'TDS_Routine_Preferences.json'] = JSON.stringify({ schemaVersion: 2, seriesPreferences: { d: defaults } });
  const p = path.resolve(__dirname, '..', 'Sandbox_Engine.js');
  const { sandbox, store } = createSandbox({ files, serialMode: true, nowMs: now * 1000,
    locals: { idx: '1', virtual_loc: here, vcar_loc: here, virtual_time: String(now), tds_pass_id: 'p1' },
    globals: { TDS_Active_Generation: GEN, Home_Coords: '51.9,-2.1', User_Loc: here, Car_Loc: here, User_At_Base: 'false', Current_Status: 'Updating' } });
  sandbox.__currentScriptPath = p;
  runScript(p, sandbox, store);
  assert(!store.runError, JSON.stringify(store.runError));
  return JSON.parse(store.locals.block_queue).rows;
}
function leaveAt(now, arrival, mode, loc, defaults) {
  const home = plan(now, arrival, mode, loc, defaults).find((r) => r.rowType === 'EOD_RETURN');
  assert(home, 'the trip home is in the plan');
  return home.apiTimeUnix;
}
const BUFFER = 5 * MIN; // default arrival and departure buffer
for (const now of [at(12, 50), at(13, 30), at(14, 30)]) {
  assert.equal(leaveAt(now, at(12, 50)), at(15) + BUFFER, 'on time, sync at ' + new Date(now * 1000).toISOString());
  assert.equal(leaveAt(now, at(12, 50), 'fixed'), at(15) + BUFFER, 'fixed end');
}
for (const now of [at(13, 20), at(13, 50), at(14, 30)]) {
  assert.equal(leaveAt(now, at(13, 20), 'shifted'), at(15, 20) + 2 * BUFFER, 'the end counts from the arrival');
}
// The later end also holds after the calendar end, while the user is still there.
for (const now of [at(15), at(15, 10), at(15, 20)]) {
  assert.equal(leaveAt(now, at(13, 20), 'shifted'), at(15, 20) + 2 * BUFFER, 'later end, sync at ' + new Date(now * 1000).toISOString());
}
// In all other cases the event is over at its calendar end.
const goesHomeNow = (now, arrival, mode, loc, why) => assert.ok(leaveAt(now, arrival, mode, loc) <= now + BUFFER, why);
goesHomeNow(at(15, 10), at(13, 20), undefined, VENUE, 'no accepted late start');
goesHomeNow(at(15, 10), at(13, 20), 'fixed', VENUE, 'fixed end');
goesHomeNow(at(15, 40), at(13, 20), 'shifted', VENUE, 'the later end is over');
const AWAY = '51.93,-2.05';
for (const [arrival, loc, why] of [[at(13, 20), AWAY, 'the user left'], [null, VENUE, 'no recorded arrival'], [at(15, 5), VENUE, 'arrival after the event']]) {
  const rows = plan(at(15, 10), arrival, 'shifted', loc);
  assert(!rows.some((r) => r.evId === id), 'not sent back: ' + why);
  assert(!rows.some((r) => r.apiTimeUnix > at(15, 10) + BUFFER), 'no later end: ' + why);
}
// A default from the history gives the same later end. The origin of the trip is not known at the event.
const route = (from, to, kind) => ({ [from + '^' + to]: { defaults: { ['IGNORELATENESS~' + kind]: true } } });
const LEARNED = route('51.9,-2.1', VENUE, 'shifted');
for (const now of [at(13, 50), at(15, 10)]) {
  assert.equal(leaveAt(now, at(13, 20), undefined, VENUE, LEARNED), at(15, 20) + 2 * BUFFER, 'learned later end');
}
assert.equal(leaveAt(at(14, 30), at(12, 50), undefined, VENUE, LEARNED), at(15) + BUFFER, 'learned, but on time');
for (const [mode, defaults, why] of [['fixed', LEARNED, 'the choice for this event has priority'],
  [undefined, route('51.9,-2.1', AWAY, 'shifted'), 'default for a different place'],
  [undefined, Object.assign({}, LEARNED, route('51.8,-2.1', VENUE, 'fixed')), 'the defaults disagree']]) {
  assert.ok(leaveAt(at(15, 10), at(13, 20), mode, VENUE, defaults) <= at(15, 10) + BUFFER, why);
}
console.log('PASS: event end is stable');
