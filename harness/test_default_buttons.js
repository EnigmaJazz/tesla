// The buttons "Set Default" and "Remove Default": planner or handler -> notification
// -> UI_Defaults -> Default.js -> router -> Override Handler. The inline code comes
// from tasker/build_project.py, so the test runs the code that the phone runs.
process.env.TZ = 'Europe/London';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { createSandbox } = require('./mock_tasker');
const { runScript } = require('./runner');

const ROOT = path.join(__dirname, '..');
const DATA = 'Tasker/Tesla/Data/';
const PREFS = DATA + 'TDS_Routine_Preferences.json';
const HOME = '51.9,-2.1';
const VENUE = '51.95,-2.05';
const now = Date.UTC(2026, 11, 28, 9) / 1000;
const start = now + 5 * 60; // too late by car: the planner uses a default only then
const SERIES = 'gym';
const ID = SERIES + '_' + start.toString(36);
const KEY = SERIES + '^' + HOME + '^' + VENUE + '^LIFT';
const builder = fs.readFileSync(path.join(ROOT, 'tasker', 'build_project.py'), 'utf8');

function inline(name, locals) {
  const code = new RegExp('^' + name + ' = r"""([\\s\\S]*?)"""', 'm').exec(builder)[1];
  const vars = Object.assign({}, locals);
  new Function('local', 'setLocal', code)((k) => vars[k], (k, v) => { vars[k] = v; });
  return vars;
}
function run(script, files, locals, globals) {
  const { sandbox, store } = createSandbox({ files, locals, globals: globals || {}, serialMode: true, nowMs: now * 1000 });
  runScript(path.join(ROOT, script), sandbox, store);
  assert(!store.runError, script + ' ' + JSON.stringify(store.runError));
  return store;
}
function press(action, files) {
  const staged = run('Default.js', files, { command_text: action }).locals;
  const next = createSandbox({ files, serialMode: true, nowMs: now * 1000 });
  next.sandbox.stateCommand(staged.par1, JSON.parse(staged.par2));
  return { prefs: JSON.parse(next.store.files[PREFS]), files: next.store.files, keys: inline('DEFAULT_KEYS', { par1: action }) };
}

// Set Default, from the proposal after the third choice.
const set = press('TDS_SET_DEFAULT|' + KEY, {});
assert.equal(set.prefs.seriesPreferences[SERIES][HOME + '^' + VENUE].defaults.LIFT, true, 'the default is stored');
assert.equal(set.keys.cancel_key, KEY, 'the proposal notification closes');

// The planner uses the default and shows a notification with "Remove Default".
const files = Object.assign({}, set.files, {
  [DATA + 'TDS_Master.json']: JSON.stringify([{ id: ID, title: 'Gym | pool', desc: '', start: start, end: start + 3600, loc: 'gym', coords: VENUE }])
});
const planned = run('Sandbox_Engine.js', files, { idx: '1', virtual_loc: HOME, vcar_loc: HOME, virtual_time: String(now) },
  { User_Loc: HOME, Car_Loc: HOME, Home_Coords: HOME, User_At_Base: 'true', Current_Status: 'Idle' });
const env = JSON.parse(planned.locals.block_queue);
assert.equal(env.notifications.length, 1, 'one notification for the default: ' + planned.locals.block_queue);
const note = inline('PICK_NOTIFICATION', { block_env: planned.locals.block_queue, n: '1' });
assert.equal(note.notif_action, 'TDS_CLEAR_DEFAULT|' + KEY, 'the button holds the route key');

const removed = press(note.notif_action, files);
assert.deepEqual(removed.prefs.seriesPreferences, {}, 'the default is removed');
assert.equal(removed.keys.cancel_series, note.notif_id, 'the applied notification closes');
console.log('PASS: default buttons');
