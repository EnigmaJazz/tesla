// A return leg with no fixed time starts "now" on every pass. It must not cause a
// sync every 10 minutes while the user is away from the car.
process.env.TZ = 'UTC';
const assert = require('node:assert/strict');
const path = require('node:path');
const { createSandbox } = require('./mock_tasker');
const { runScript } = require('./runner');

const NOW = 1700000000;
const leg = (id, inMins, policy, mode) => ({ targetEventId: id, targetTitle: id, targetCoords: '51.9,-2.1', mode: mode || 'DRIVE',
  departurePolicy: policy, departUnix: NOW + inMins * 60, arriveUnix: NOW + inMins * 60 + 600, durationSecs: 600 });
const HOME_NOW = [leg('REC_PIT_a', 0, 'ASAP', 'WALK'), leg('PIT_a', 12, 'ASAP')];

let hvac = '';
function syncMins(legs, connected) {
  const { sandbox, store } = createSandbox({ nowMs: NOW * 1000, globals: { Car_Connected: connected || 'false', Current_Status: 'Walking' },
    files: { 'Tasker/Tesla/Data/Itin_Master.json': JSON.stringify(legs) } });
  runScript(path.resolve(__dirname, '..', 'Dispatcher.js'), sandbox, store);
  assert(!store.runError, JSON.stringify(store.runError));
  hvac = store.locals.do_tesla_hvac;
  const [h, m] = store.globals.Next_Sync.split('.').map(Number);
  const now = new Date(NOW * 1000);
  return (h * 60 + m - now.getUTCHours() * 60 - now.getUTCMinutes() + 1440) % 1440;
}

const tests = {
  'a return with no later event waits an hour': () => assert.equal(syncMins(HOME_NOW), 60),
  'a return before an event tomorrow waits an hour': () => assert.equal(syncMins(HOME_NOW.concat(leg('ev', 1200, 'JIT'))), 60),
  'a timed event soon after the return keeps the short interval': () => assert.equal(syncMins(HOME_NOW.concat(leg('ev', 25, 'JIT'))), 10),
  'a late event keeps the short interval': () => assert.equal(syncMins([leg('REC_EV_a', 0, 'ASAP', 'WALK'), leg('ev', 12, 'ASAP')]), 10),
  'a return at a fixed time keeps the short interval before it starts': () => assert.equal(syncMins([leg('EOD_FINAL_a', 15, 'ASAP')]), 10),
  'a return with no fixed time does not start the climate': () => { syncMins(HOME_NOW); assert.equal(hvac, 'false'); },
  'a return at a fixed time starts the climate': () => { syncMins([leg('EOD_FINAL_a', 12, 'ASAP')]); assert.equal(hvac, 'true'); },
  'a connected car keeps the short interval': () => assert.equal(syncMins(HOME_NOW, 'true'), 10)
};
let failed = 0;
Object.keys(tests).forEach((n) => { try { tests[n](); console.log('PASS: ' + n); } catch (e) { failed++; console.log('FAIL: ' + n + ' - ' + e.message); } });
process.exit(failed ? 1 : 0);
