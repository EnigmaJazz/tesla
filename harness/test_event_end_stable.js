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

function leaveAt(now, arrival, mode) {
  const files = {
    [DATA + 'TDS_Run_Manifest.json']: JSON.stringify({ schemaVersion: 2, state: 'committed', activeGeneration: GEN, eventsPath: DATA + 'e.json', masterPath: DATA + 'e.json', itineraryPath: DATA + 'i.json' }),
    [DATA + 'e.json']: JSON.stringify([event]), [DATA + 'i.json']: '[]',
    [DATA + 'TDS_Trip_State.json']: JSON.stringify({ schemaVersion: 1, revision: 0, trips: { [id]: { tripId: id, lifecycleState: 'COMPLETED', observedArrivalUnix: arrival } }, stops: {}, manualSessions: {} })
  };
  if (mode) files[DATA + 'TDS_Overrides.json'] = JSON.stringify({ schemaVersion: 1, eventOverrides: { [id]: { ignoreLateness: true, latenessMode: mode } } });
  const p = path.resolve(__dirname, '..', 'Sandbox_Engine.js');
  const { sandbox, store } = createSandbox({ files, serialMode: true, nowMs: now * 1000,
    locals: { idx: '1', virtual_loc: VENUE, vcar_loc: VENUE, virtual_time: String(now), tds_pass_id: 'p1' },
    globals: { TDS_Active_Generation: GEN, Home_Coords: '51.9,-2.1', User_Loc: VENUE, Car_Loc: VENUE, User_At_Base: 'false', Current_Status: 'Updating' } });
  sandbox.__currentScriptPath = p;
  runScript(p, sandbox, store);
  assert(!store.runError, JSON.stringify(store.runError));
  const home = JSON.parse(store.locals.block_queue).rows.find((r) => r.rowType === 'EOD_RETURN');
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
console.log('PASS: event end is stable');
