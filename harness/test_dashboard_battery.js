// The Dashboard battery model: a short stay at a charger adds only part of a
// charge, and a stay away from a charger is shown with the charge that it needs.
process.env.TZ = 'Europe/London';
const assert = require('node:assert/strict');
const path = require('node:path');
const { createSandbox } = require('./mock_tasker');
const { runScript } = require('./runner');

const DATA = 'Tasker/Tesla/Data/';
const GEN = 'gen:1700000000:ab12';
const SCRIPT = path.resolve(__dirname, '..', 'Dashboard.js');
const HOME = '51.9,-2.1', OFFICE = '51.94,-2.02', FAR = '53.3,-3.1';
const at = (day, h, m) => new Date(2026, 11, day, h, m || 0).getTime() / 1000;
const leg = (title, coords, dep, arr, miles, extra) => Object.assign({
  targetEventId: title.toLowerCase(), targetTitle: title, targetCoords: coords, mode: 'DRIVE',
  departUnix: dep, arriveUnix: arr, durationSecs: arr - dep, distanceMiles: miles
}, extra);

function render(legs, globals, nowSec) {
  const files = {};
  files[DATA + 'TDS_Run_Manifest.json'] = JSON.stringify({ schemaVersion: 2, state: 'committed', activeGeneration: GEN, itineraryPath: DATA + 'Itin_Master.x.json' });
  files[DATA + 'Itin_Master.x.json'] = JSON.stringify(legs);
  const { sandbox, store } = createSandbox({
    files, locals: {}, nowMs: nowSec * 1000,
    globals: Object.assign({ Home_Coords: HOME, User_Loc: OFFICE, Car_Loc: OFFICE, Max_Range: '300', Car_Battery: '50' }, globals)
  });
  runScript(SCRIPT, sandbox, store);
  assert(!store.runError, JSON.stringify(store.runError));
  assert.deepEqual(store.flashLog, []);
  return store.locals;
}

// Home for two hours, a long drive tonight, no charger there, back tomorrow.
const plan = (miles) => [
  leg('Home', HOME, at(24, 14), at(24, 14, 30), 10, { pitstopState: 'forced' }),
  leg('Party', FAR, at(24, 16, 30), at(24, 19), miles),
  leg('Home', HOME, at(25, 10), at(25, 12, 30), miles, { pitstopState: 'end_of_day' })
];

// 50% = 150 mi. Less 10 mi, plus 2 h x 25 mi = 190 mi (63%), not a full charge.
let out = render(plan(100), {}, at(24, 13, 59));
assert.match(out.ui_sub, /🌙 Away: Party, 200 mi, no charger until Fri 12:30/);
assert.match(out.ui_sub, /⚠️ About 63% at 16:30, needs 75% - charge for longer/);
assert.equal(out.batt_alert, 'true');
assert.match(out.ui_batt_alert, /needs 75%/);
// Needed now: 225 mi for the trip, less 50 mi from the stay, plus 10 mi to get home, plus the sentry minute.
assert.equal(out.ui_batt_needed, '62');

// The same plan with sufficient charge: the stay away still shows, without an alert.
out = render(plan(100), { Car_Battery: '80' }, at(24, 13, 59));
assert.match(out.ui_sub, /🌙 Away: Party/);
assert.match(out.ui_sub, /✅ About 93% at 16:30, needs 75%/);
assert.equal(out.batt_alert, 'false');

// The charge limit stops the gain.
out = render(plan(100), { Car_Battery: '70', Car_Charge_Limit: '70' }, at(24, 13, 59));
assert.match(out.ui_sub, /About 70% at 16:30, needs 75% - raise the 70% charge limit/);

// A round trip above the full range needs a charge on the way.
out = render(plan(160), { Car_Battery: '100' }, at(24, 13, 59));
assert.match(out.ui_sub, /needs 115% - charge on the way/);
assert.equal(out.batt_alert, 'true');

// An unset limit, and a charger at the destination: no stay away from a charger.
const charged = plan(100);
charged[1].targetDesc = '#charge';
out = render(charged, { Car_Battery: '60', Car_Charge_Limit: '%charge_limit' }, at(24, 13, 59));
assert.doesNotMatch(out.ui_sub, /Away/);
assert.equal(out.batt_alert, 'false');

// A car at home that charges now can still be short.
out = render(plan(100).slice(1), { User_Loc: HOME, Car_Loc: HOME, Charging: 'Charging', Car_Battery: '40' }, at(24, 15, 30));
assert.equal(out.ui_is_charging, 'true');
assert.equal(out.batt_alert, 'true');
assert.match(out.ui_sub, /About 48% at 16:30/);

// An ordinary day at home has no trip lines, and a text unit is accepted.
out = render([leg('Office', OFFICE, at(24, 9), at(24, 9, 20), 8), leg('Home', HOME, at(24, 17), at(24, 17, 20), 8)],
  { User_Loc: HOME, Car_Loc: HOME, Range_Unit: 'mi' }, at(24, 8));
assert.doesNotMatch(out.ui_sub, /Away|🛣️|NaN/);
assert.equal(out.batt_alert, 'false');

// No trips.
out = render([], {}, at(24, 8));
assert.equal(out.batt_alert, 'false');
assert.match(out.ui_sub, /No upcoming trips/);

console.log('PASS: dashboard battery model');
