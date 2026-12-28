// During a sync the Dashboard shows the first trips, marked as interim, without a
// battery warning. The end of the sync shows the full plan.
process.env.TZ = 'Europe/London';
const assert = require('node:assert/strict');
const path = require('node:path');
const { createSandbox } = require('./mock_tasker');
const { runScript } = require('./runner');

const DATA = 'Tasker/Tesla/Data/';
const GEN = 'gen:1700000000:ab12';
const HOME = '51.9,-2.1', AWAY = '53.3,-3.1';
const at = (h) => new Date(2026, 11, 28, h).getTime() / 1000;
const PASS = String(at(10));
const leg = (title, coords, dep, passId, extra) => Object.assign({ targetEventId: title, targetTitle: title, targetCoords: coords, mode: 'DRIVE',
  departUnix: dep, arriveUnix: dep + 3600, durationSecs: 3600, distanceMiles: 100, passId: passId }, extra);

function render(legs, openPass) {
  const { sandbox, store } = createSandbox({ locals: {}, nowMs: (at(10) + 60) * 1000,
    files: { [DATA + 'TDS_Run_Manifest.json']: JSON.stringify({ schemaVersion: 2, state: 'committed', activeGeneration: GEN, itineraryPath: DATA + 'i.json' }), [DATA + 'i.json']: JSON.stringify(legs) },
    globals: { Home_Coords: HOME, User_Loc: AWAY, Car_Loc: AWAY, Max_Range: '300', Car_Battery: '20', Current_Status: 'At Visit', TDS_Open_Pass: openPass } });
  runScript(path.resolve(__dirname, '..', 'Dashboard.js'), sandbox, store);
  assert(!store.runError, JSON.stringify(store.runError));
  assert.deepEqual(store.flashLog, []);
  return { sub: store.locals.ui_sub, title: store.locals.ui_next_loc, alert: store.locals.batt_alert, pass: store.globals.TDS_Dash_Pass || '' };
}
const HOME_LEG = (p) => leg('Home', HOME, at(11), p, { pitstopState: 'forced' });

const tests = {
  'the first trips of a sync are marked as interim': () => {
    const r = render([HOME_LEG(PASS)], PASS);
    assert.match(r.sub, /^⏳ INTERIM/);
    assert.match(r.sub, /11:00 🚗 to Home \(Pitstop\)/);
    assert.match(r.title, /^⏳ At Visit/);
    assert.equal(r.pass, PASS);
  },
  'an interim plan gives no battery warning': () => {
    const r = render([HOME_LEG(PASS)], PASS);
    assert.equal(r.alert, 'false');
    assert.doesNotMatch(r.sub, /needs|Needed/);
  },
  'the full plan has no mark and gives the warning': () => {
    const r = render([HOME_LEG(PASS), leg('Evening', AWAY, at(18), PASS)], '');
    assert.doesNotMatch(r.sub + r.title, /⏳/);
    assert.equal(r.alert, 'true');
  },
  'the plan of the previous sync is not interim': () => {
    const r = render([HOME_LEG('older')], PASS);
    assert.doesNotMatch(r.sub, /INTERIM/);
    assert.equal(r.pass, '');
  },
  'no trip is planned yet: the next cycle tries again': () => {
    const r = render([], PASS);
    assert.match(r.sub, /not ready/);
    assert.doesNotMatch(r.sub, /No upcoming trips/);
    assert.equal(r.pass, '');
  }
};
let failed = 0;
Object.keys(tests).forEach((n) => { try { tests[n](); console.log('PASS: ' + n); } catch (e) { failed++; console.log('FAIL: ' + n + ' - ' + e.message); } });
process.exit(failed ? 1 : 0);
