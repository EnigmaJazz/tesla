// A car away from base comes back: after an unplanned trip, from a logged stop
// and on a day without events. A walk with the car at base makes no return.
process.env.TZ = 'Europe/London';
const assert = require('node:assert/strict');
const path = require('node:path');
const { createSandbox } = require('./mock_tasker');
const { runScript } = require('./runner');

const DATA = 'Tasker/Tesla/Data/';
const GEN = 'gen:1798207200:ab12';
const at = (d, h) => Date.UTC(2026, 11, d, h) / 1000;
const HOME = '51.9,-2.1', AWAY = '52.1,-2.3', OFFICE = '51.94,-2.02';
const NOW = at(25, 14);
const workId = 'w1_' + at(29, 9).toString(36) + '_IN';
const WORK = { id: workId, title: 'Start: Work', desc: '', start: at(29, 9), end: at(29, 9) + 60, deadline: at(29, 17), loc: 'office', coords: OFFICE };
const STOP = [at(25, 13), at(25, 17), AWAY, 'false', 'Stop', 'Temp'].join('~');

function rows(events, o) {
  const files = {
    [DATA + 'TDS_Run_Manifest.json']: JSON.stringify({ schemaVersion: 2, state: 'committed', activeGeneration: GEN, eventsPath: DATA + 'e.json', masterPath: DATA + 'm.json', itineraryPath: DATA + 'i.json' }),
    [DATA + 'e.json']: JSON.stringify(events), [DATA + 'm.json']: JSON.stringify(events), [DATA + 'i.json']: '[]',
    [DATA + 'TDS_Trip_State.json']: JSON.stringify({ schemaVersion: 1, revision: 0, trips: {}, stops: {}, manualSessions: {} }),
    [DATA + 'TDS_Base_Geocodes.txt']: o.bases || '',
    [DATA + 'TDS_Overrides.json']: JSON.stringify(o.overrides || {})
  };
  const loc = o.loc || AWAY, car = o.car || AWAY;
  const { sandbox, store } = createSandbox({ files, nowMs: NOW * 1000, serialMode: true,
    locals: { idx: '1', virtual_loc: loc, vcar_loc: car, virtual_time: String(NOW), tds_pass_id: 'p1' },
    globals: { TDS_Active_Generation: GEN, Home_Coords: HOME, User_Loc: loc, Car_Loc: car, User_At_Base: 'false', Current_Status: 'Idle', Departure_Buffer_Mins: '5', Arrival_Buffer_Mins: '5', Max_Walk_Meters: '8046' } });
  const p = path.resolve(__dirname, '..', 'Sandbox_Engine.js');
  sandbox.__currentScriptPath = p;
  runScript(p, sandbox, store);
  assert(!store.runError, JSON.stringify(store.runError));
  assert(!store.flashLog.some((l) => /SANDBOX_CRASH/.test(l)), store.flashLog.join('\n'));
  return JSON.parse(store.locals.block_queue).rows;
}
function assertHome(r, leaveUnix) {
  assert.equal(r.length, 1);
  assert.equal(r[0].rowType, 'EOD_RETURN');
  assert.equal(r[0].coords, HOME);
  if (leaveUnix) assert.equal(r[0].apiTimeUnix, leaveUnix);
}

const tests = {
  'an unplanned trip returns home before work next week': () => assertHome(rows([WORK], {})),
  'a logged stop returns home when the stop ends': () => assertHome(rows([WORK], { bases: STOP }), at(25, 17)),
  'a skipped pitstop does not cancel the overnight return': () => assertHome(rows([WORK], { overrides: { Skipped_Pitstops: workId } })),
  'a day without events returns the car home': () => assertHome(rows([], {})),
  'a logged stop without later events returns home when it ends': () => assertHome(rows([], { bases: STOP }), at(25, 17)),
  'a walk with the car at home makes no return': () => assert.deepEqual(rows([], { loc: '51.906,-2.1', car: HOME }), []),
  'a day without events at home makes no travel': () => assert.deepEqual(rows([], { loc: HOME, car: HOME }), [])
};
let failed = 0;
Object.keys(tests).forEach((n) => { try { tests[n](); console.log('PASS: ' + n); } catch (e) { failed++; console.log('FAIL: ' + n + ' - ' + e.message); } });
process.exit(failed ? 1 : 0);
