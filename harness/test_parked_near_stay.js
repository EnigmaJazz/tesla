// A user who parks near a stay (work) has arrived, on time or late. The planner
// must not plan the walk in at the end of the stay.
process.env.TZ = 'Europe/London';
const assert = require('node:assert/strict');
const path = require('node:path');
const { createSandbox } = require('./mock_tasker');
const { runScript } = require('./runner');

const DATA = 'Tasker/Tesla/Data/';
const at = (h, m) => Date.UTC(2026, 11, 28, h, m || 0) / 1000;
const OFFICE = '51.94,-2.02';
const id = 'work_' + at(9).toString(36);
const events = [
  { id: id + '_IN', title: 'Start: Work', desc: '', start: at(9), end: at(9) + 60, deadline: at(17), loc: 'office', coords: OFFICE },
  { id: id + '_OUT', title: 'End: Work', desc: '', start: at(17) - 60, end: at(17), deadline: at(17), loc: 'office', coords: OFFICE }
];

function rows(userLoc, now, virtualLoc) {
  const files = {
    [DATA + 'TDS_Run_Manifest.json']: JSON.stringify({ schemaVersion: 2, state: 'committed', activeGeneration: 'gen:1798441200:ab12', eventsPath: DATA + 'e.json', masterPath: DATA + 'e.json', itineraryPath: DATA + 'i.json' }),
    [DATA + 'e.json']: JSON.stringify(events), [DATA + 'i.json']: '[]',
    [DATA + 'TDS_Trip_State.json']: JSON.stringify({ schemaVersion: 1, revision: 0, trips: {}, stops: {}, manualSessions: {} })
  };
  const p = path.resolve(__dirname, '..', 'Sandbox_Engine.js');
  const from = virtualLoc || userLoc;
  const { sandbox, store } = createSandbox({ files, serialMode: true, nowMs: now * 1000,
    locals: { idx: virtualLoc ? '2' : '1', virtual_loc: from, vcar_loc: from, virtual_time: String(now), tds_pass_id: 'p1' },
    globals: { TDS_Active_Generation: 'gen:1798441200:ab12', Home_Coords: '51.9,-2.1', User_Loc: userLoc, Car_Loc: userLoc, User_At_Base: 'false', Current_Status: 'Updating' } });
  sandbox.__currentScriptPath = p;
  runScript(p, sandbox, store);
  assert(!store.runError, JSON.stringify(store.runError));
  return JSON.parse(store.locals.block_queue).rows;
}

const PARKED = '51.9415,-2.02'; // 167 m from the office
for (const now of [at(8, 50), at(9, 40), at(11)]) {
  const out = rows(PARKED, now);
  const work = out.filter((r) => r.title === 'Work');
  assert.equal(work.length, 1, 'only the observation row');
  assert.equal(work[0].coords, PARKED, 'the row makes no travel');
  assert(out.some((r) => r.rowType === 'EOD_RETURN'), 'the return home stays in the plan');
}
// A user farther away still gets the walk in, now.
assert.equal(rows('51.943,-2.02', at(9, 40))[0].coords, OFFICE);
// A planned position (lunch near the office) is not the live position.
assert.equal(rows('51.9,-2.1', at(9, 40), PARKED).find((r) => r.title === 'Work').coords, OFFICE);
console.log('PASS: parked near a stay');
