// INV-0.1: a pass that reads the live location plans from that result. The
// reducer updates %User_At_Base only after the planner ends, so a stale value
// must not make the first trip leave at once.
process.env.TZ = 'Europe/London';
const assert = require('node:assert/strict');
const path = require('node:path');
const { createSandbox } = require('./mock_tasker');
const { runScript } = require('./runner');

const DATA = 'Tasker/Tesla/Data/';
const at = (h, m) => Date.UTC(2026, 11, 28, h, m || 0) / 1000;
const HOME = '51.9,-2.1';
const ev = [{ id: 'dentist_' + at(9).toString(36), title: 'Dentist', desc: '', start: at(9), end: at(10), loc: 'dentist', coords: '51.915,-2.08' }];

function firstPolicy(userLoc, staleAtBase) {
  const files = {
    [DATA + 'TDS_Run_Manifest.json']: JSON.stringify({ schemaVersion: 2, state: 'committed', activeGeneration: 'gen:1798441200:ab12', eventsPath: DATA + 'e.json', masterPath: DATA + 'e.json', itineraryPath: DATA + 'i.json' }),
    [DATA + 'e.json']: JSON.stringify(ev), [DATA + 'i.json']: '[]',
    [DATA + 'TDS_Trip_State.json']: JSON.stringify({ schemaVersion: 1, revision: 0, trips: {}, stops: {}, manualSessions: {} })
  };
  const p = path.resolve(__dirname, '..', 'Sandbox_Engine.js');
  const { sandbox, store } = createSandbox({ files, serialMode: true, nowMs: at(7) * 1000,
    locals: { idx: '1', virtual_loc: userLoc, vcar_loc: userLoc, virtual_time: String(at(7)), tds_pass_id: 'p1' },
    globals: { TDS_Active_Generation: 'gen:1798441200:ab12', Home_Coords: HOME, User_Loc: userLoc, Car_Loc: userLoc, User_At_Base: staleAtBase, Current_Status: 'Updating', Max_Walk_Meters: '0' } });
  sandbox.__currentScriptPath = p;
  runScript(p, sandbox, store);
  assert(!store.runError, JSON.stringify(store.runError));
  return JSON.parse(store.locals.block_queue).rows.find((r) => r.title === 'Dentist').departurePolicy;
}
assert.equal(firstPolicy(HOME, 'false'), 'JIT', 'at home, a stale away value');
assert.equal(firstPolicy(HOME, 'true'), 'JIT', 'at home, a correct value');
assert.equal(firstPolicy('51.94,-2.02', 'true'), firstPolicy('51.94,-2.02', 'false'), 'away, the stale value has no effect');
console.log('PASS: the planner uses the live location of the same pass');
