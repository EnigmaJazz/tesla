// The user stayed longer than planned, so the trip home is overdue when the car
// connects. The car must still get the route home.
process.env.TZ = 'UTC';
const assert = require('node:assert/strict');
const path = require('node:path');
const { createSandbox } = require('./mock_tasker');
const { runScript } = require('./runner');

const NOW = 1700000000;
const HOME = '51.9,-2.1';
const GYM = '51.915,-2.08';
const WORK = '52.45,-1.9';
const leg = (id, inMins, policy, coords) => ({ targetEventId: id, targetTitle: id, targetCoords: coords, mode: 'DRIVE',
  departurePolicy: policy, departUnix: NOW + inMins * 60, arriveUnix: NOW + inMins * 60 + 600, durationSecs: 600 });
const home = (inMins) => leg('EOD_FINAL_a', inMins, 'ASAP', HOME);
const TOMORROW = leg('work', 1200, 'JIT', WORK);

function dispatch(legs, globals) {
  const { sandbox, store } = createSandbox({ nowMs: NOW * 1000,
    globals: Object.assign({ Car_Connected: 'true', User_Loc: GYM, Current_Status: 'Idle', Tesla_Last_Nav: GYM }, globals),
    files: { 'Tasker/Tesla/Data/Itin_Master.json': JSON.stringify(legs) } });
  runScript(path.resolve(__dirname, '..', 'Dispatcher.js'), sandbox, store);
  assert(!store.runError, JSON.stringify(store.runError));
  return { to: store.locals.itin_loc1, nav: store.locals.do_tesla_nav, coords: store.locals.tds_next_coords };
}
const ROUTE_HOME = { to: 'EOD_FINAL_a', nav: 'true', coords: HOME };

const tests = {
  'the old plan: home was due 40 minutes ago': () => assert.deepEqual(dispatch([home(-40)]), ROUTE_HOME),
  'the old plan, with an event tomorrow': () => assert.deepEqual(dispatch([home(-40), TOMORROW]), ROUTE_HOME),
  'the new plan: the sync ended after the planned departure': () => assert.deepEqual(dispatch([home(-1), TOMORROW]), ROUTE_HOME),
  'an event that is due now is before the later trip home': () => {
    const r = dispatch([leg('lunch', -1, 'ASAP', WORK), home(240)]);
    assert.deepEqual(r, { to: 'lunch', nav: 'true', coords: WORK });
  },
  'at home, an old trip home is not sent': () => {
    const r = dispatch([home(-40), TOMORROW], { User_Loc: HOME });
    assert.deepEqual([r.to, r.nav], ['work', 'false']);
  },
  'an old trip to an event is not sent': () => assert.equal(dispatch([leg('ev', -40, 'JIT', WORK)]).nav, 'false'),
  'without the car, the future trip stays first': () => {
    const r = dispatch([home(-40), TOMORROW], { Car_Connected: 'false' });
    assert.deepEqual([r.to, r.nav], ['work', 'false']);
  },
  'after the relevance deadline, an old trip home is not sent': () => assert.equal(dispatch([home(-300), TOMORROW]).to, 'work'),
  'the same route is not sent again': () => assert.equal(dispatch([home(-1), TOMORROW], { Tesla_Last_Nav: HOME }).nav, 'false')
};
let failed = 0;
Object.keys(tests).forEach((n) => { try { tests[n](); console.log('PASS: ' + n); } catch (e) { failed++; console.log('FAIL: ' + n + ' - ' + e.message.split('\n').slice(0, 12).join(' ')); } });
process.exit(failed ? 1 : 0);
