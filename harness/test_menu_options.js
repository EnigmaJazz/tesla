// The menu shows only the options that can do something now and that are not already
// a button on the dashboard. Each label has an action in tasker/build_project.py.
process.env.TZ = 'Europe/London';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { createSandbox } = require('./mock_tasker');
const { runScript } = require('./runner');

const ROOT = path.join(__dirname, '..');
const DATA = 'Tasker/Tesla/Data/';
const HOME = '51.9,-2.1', STAY = '53.3,-3.1', VENUE = '51.95,-2.05';
const now = Date.UTC(2026, 11, 30, 12) / 1000;
const ID = 'gym_' + (now + 3600).toString(36);
const leg = (extra) => Object.assign({ targetEventId: ID, targetTitle: 'Gym', targetCoords: VENUE, mode: 'WALK', departUnix: now + 1800, arriveUnix: now + 3600, durationSecs: 1800, pitstopState: 'false' }, extra);

function exec(script, legs, globals, files) {
  const { sandbox, store } = createSandbox({ serialMode: true, nowMs: now * 1000,
    files: Object.assign({ [DATA + 'TDS_Run_Manifest.json']: JSON.stringify({ schemaVersion: 2, state: 'committed', activeGeneration: 'gen:1700000000:ab12', itineraryPath: DATA + 'i.json' }), [DATA + 'i.json']: JSON.stringify(legs) }, files),
    globals: Object.assign({ Home_Coords: HOME, TDS_Return_Coords: HOME, User_Loc: HOME, Car_Loc: HOME, Car_Connected: 'false', Current_Status: 'Idle' }, globals) });
  runScript(path.join(ROOT, script), sandbox, store);
  assert(!store.runError, JSON.stringify(store.runError));
  assert.deepEqual(store.flashLog, []);
  return store;
}
const MARKS = { Depart: 'Depart Now', Stop: 'Log a stop', Delay: 'Delay', Drive: 'Drive Instead', Undo: 'Undo Drive', Pitstop: 'Add Pitstop', Find: 'Find Car', Base: 'Route to Base', Home: 'Route Home', Sync: 'Sync' };
const menu = (legs, globals, files) => exec('Menu_Options.js', legs, globals, files).locals.menu_options.split(',')
  .map((label) => Object.keys(MARKS).find((k) => label.endsWith(MARKS[k])) || label).join(' ');

const tests = {
  'at home without trips: only Sync': () => assert.equal(menu([]), 'Sync'),
  'at home before a walk': () => assert.equal(menu([leg()]), 'Depart Delay Drive Sync'),
  'away from home': () => assert.equal(menu([leg()], { User_Loc: VENUE }), 'Depart Stop Delay Drive Pitstop Find Home Sync'),
  'in the car': () => assert.equal(menu([leg({ mode: 'DRIVE' })], { User_Loc: VENUE, Car_Loc: VENUE, Car_Connected: 'true' }), 'Depart Stop Delay Pitstop Home Sync'),
  'at a stay: only the route home': () => assert.equal(menu([], { User_Loc: STAY, Car_Loc: STAY, TDS_Return_Coords: STAY }), 'Home Sync'),
  'out during a stay: both routes': () => assert.equal(menu([], { User_Loc: VENUE, Car_Loc: VENUE, TDS_Return_Coords: STAY }), 'Stop Find Base Home Sync'),
  'dashboard buttons are not repeated': () => assert.equal(menu([leg()], { User_Loc: VENUE, TDS_Dash_Buttons: 'TDS_Delay,TDS_Find,TDS_Return_Base' }), 'Depart Stop Drive Pitstop Sync'),
  'a return leg cannot change to a drive or a pitstop': () => assert.equal(menu([leg({ targetEventId: 'EOD_' + ID, mode: 'WALK' })], { User_Loc: VENUE }), 'Depart Stop Delay Find Home Sync'),
  'a chosen drive can be removed': () => assert.equal(menu([leg({ mode: 'DRIVE' })], {}, { [DATA + 'TDS_Overrides.json']: JSON.stringify({ schemaVersion: 2, eventOverrides: { [ID]: { mode: 'DRIVE' } } }) }), 'Depart Delay Undo Sync'),
  'a trip that is complete or far ahead cannot start': () => {
    assert.equal(menu([leg({ departUnix: now + 2 * 86400 })]), 'Drive Sync');
    assert.equal(menu([leg({ mode: 'DRIVE' })], {}, { [DATA + 'TDS_Trip_State.json']: JSON.stringify({ trips: { [ID]: { lifecycleState: 'COMPLETED' } } }) }), 'Sync');
  },
  'an active delay can be cleared without a trip': () => assert.equal(menu([], { TDS_Hold_Until: String(now + 600) }), 'Delay Sync'),
  'pending stops can be logged at home': () => assert.equal(menu([leg({ mode: 'DRIVE', pendingStopsRaw: '10,20' })]), 'Depart Stop Delay Sync'),
  'unknown places hide no route': () => assert.equal(menu([], { User_Loc: '%User_Loc', Car_Loc: '%Car_Loc', TDS_Dash_Buttons: '%TDS_Dash_Buttons' }), 'Stop Home Sync'),
  'the dashboard records its buttons': () => {
    const g = { User_Loc: VENUE, Car_Loc: HOME, Max_Range: '300', Car_Battery: '80' };
    const s = exec('Dashboard.js', [leg({ departUnix: now + 600 })], g);
    const shown = [1, 2, 3].map((n) => s.locals['ui_b' + n + '_a']).filter(Boolean).join(',');
    assert.notEqual(shown, '');
    assert.equal(s.globals.TDS_Dash_Buttons, shown);
  },
  'each label has its action in the project': () => {
    const pairs = (text, re) => [...text.matchAll(re)].map((m) => m[1] + '=' + m[2]).sort();
    const builder = fs.readFileSync(path.join(ROOT, 'tasker', 'build_project.py'), 'utf8').split('MENU = [')[1].split('\n]')[0];
    const script = fs.readFileSync(path.join(ROOT, 'Menu_Options.js'), 'utf8').replace('SYNC_LABEL, ', '"🔄 Sync", ');
    assert.deepEqual(pairs(script, /\["([^"]+)", "(TDS_[^"]+)"/g), pairs(builder, /\("([^"]+)", "(TDS_[^"]+)"\)/g));
  }
};
let failed = 0;
Object.keys(tests).forEach((n) => { try { tests[n](); console.log('PASS: ' + n); } catch (e) { failed++; console.log('FAIL: ' + n + ' - ' + e.message); } });
process.exit(failed ? 1 : 0);
