// During a planning pass the committed itinerary holds only the legs planned so
// far. The car can get the first route then, but only when no later leg can join it.
process.env.TZ = 'UTC';
const assert = require('node:assert/strict');
const path = require('node:path');
const { createSandbox } = require('./mock_tasker');
const { runScript } = require('./runner');

const NOW = 1700000000;
const A = '51.9,-2.1';
const B = '51.95,-2.0';
const C = '52.45,-1.9';
const PASS = '1699999900';
const leg = (id, inMins, coords, passId) => ({ targetEventId: id, targetTitle: id, targetCoords: coords, mode: 'DRIVE', passId: passId || PASS,
  departurePolicy: 'ASAP', departUnix: NOW + inMins * 60, arriveUnix: NOW + (inMins + 10) * 60, durationSecs: 600 });

function dispatch(legs, globals, locals) {
  const { sandbox, store } = createSandbox({ nowMs: NOW * 1000, locals: locals || {},
    globals: Object.assign({ Car_Connected: 'true', User_Loc: '51.8,-2.2', Current_Status: 'Updating', TDS_Open_Pass: PASS, Tesla_Last_Scheduled: '0' }, globals),
    files: { 'Tasker/Tesla/Data/Itin_Master.json': JSON.stringify(legs) } });
  runScript(path.resolve(__dirname, '..', 'Dispatcher.js'), sandbox, store);
  assert(!store.runError, JSON.stringify(store.runError));
  const l = store.locals;
  return { nav: l.do_tesla_nav, coords: l.tds_next_coords, sent: store.globals.TDS_Nav_Pass || '', others: [l.do_tesla_schedule, l.do_tesla_hvac, l.do_tesla_cancel].join(), sync: store.globals.Next_Sync };
}
const tests = {
  'one leg so far: wait, a second stop can follow': () => {
    const r = dispatch([leg('a', 1, A)]);
    assert.deepEqual([r.nav, r.sent], ['false', '']);
  },
  'two close stops so far: wait, a third can follow': () => {
    const r = dispatch([leg('a', 1, A), leg('b', 25, B)]);
    assert.deepEqual([r.nav, r.sent], ['false', '']);
  },
  'the next leg is hours later: send the first at once': () => {
    const r = dispatch([leg('a', 1, A), leg('b', 300, B)]);
    assert.deepEqual([r.nav, r.coords, r.sent], ['true', A, PASS]);
  },
  'two close stops, then a long stay: send both, in the order for the car': () => {
    const r = dispatch([leg('a', 1, A), leg('b', 25, B), leg('c', 300, C)]);
    assert.deepEqual([r.nav, r.coords, r.sent], ['true', B + '~' + A, PASS]);
  },
  'the complete plan gives the same route, so it is not sent again': () => {
    const legs = [leg('a', 1, A), leg('b', 25, B), leg('c', 300, C)];
    const early = dispatch(legs).coords;
    const r = dispatch(legs.concat(leg('d', 600, A)), { TDS_Open_Pass: '', Tesla_Last_Nav: early });
    assert.deepEqual([r.nav, r.coords], ['false', early]);
  },
  'a first trip that is not due yet ends the checks for this pass': () => {
    const r = dispatch([leg('a', 200, A), leg('b', 600, B)]);
    assert.deepEqual([r.nav, r.sent], ['false', PASS]);
  },
  'a part of the plan starts no climate and no schedule, but keeps a next sync': () => {
    const r = dispatch([leg('a', 15, A), leg('b', 300, B)]);
    assert.equal(r.others, 'false,false,false');
    assert(r.sync);
  },
  'the plan of the previous pass is complete': () => assert.equal(dispatch([leg('a', 1, A, 'older')]).nav, 'true'),
  'the planning task does not send the plan of the previous pass': () => {
    const r = dispatch([leg('a', 1, A, 'older')], {}, { par1: 'during_pass' });
    assert.deepEqual([r.nav, r.sent, r.others], ['false', '', 'false,false,false']);
  },
  'without an open pass, one leg is sent': () => assert.equal(dispatch([leg('a', 1, A)], { TDS_Open_Pass: '%TDS_Open_Pass' }).nav, 'true')
};
let failed = 0;
Object.keys(tests).forEach((n) => { try { tests[n](); console.log('PASS: ' + n); } catch (e) { failed++; console.log('FAIL: ' + n + ' - ' + e.message.split('\n').join(' ')); } });
process.exit(failed ? 1 : 0);
