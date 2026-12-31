// A tap on the notification opens a scene. Dashboard.js stages the trips, Menu_Options.js
// the actions, and Dashboard_Scene.js the layout. The three run in one Tasker task.
process.env.TZ = 'Europe/London';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { createSandbox } = require('./mock_tasker');
const { runScript } = require('./runner');

const ROOT = path.join(__dirname, '..');
const DATA = 'Tasker/Tesla/Data/';
const HOME = '51.9,-2.1', AWAY = '53.3,-3.1';
const at = (h, d) => new Date(2026, 11, d || 28, h).getTime() / 1000;
const leg = (title, h, d, extra) => Object.assign({ targetEventId: title + '_abc', targetTitle: title, targetCoords: AWAY, mode: 'WALK', departUnix: at(h, d),
  arriveUnix: at(h, d) + 1800, durationSecs: 1800, pitstopState: 'false', bufferMins: 30 }, extra);

function open(legs, globals, locals) {
  const files = { [DATA + 'TDS_Run_Manifest.json']: JSON.stringify({ schemaVersion: 2, state: 'committed', activeGeneration: 'gen:1700000000:ab12', itineraryPath: DATA + 'i.json' }), [DATA + 'i.json']: JSON.stringify(legs) };
  const g = Object.assign({ Home_Coords: HOME, TDS_Return_Coords: HOME, User_Loc: HOME, Car_Loc: HOME, Car_Connected: 'false', Max_Range: '300', Car_Battery: '80',
    Current_Status: 'Idle', TDS_Dash_Buttons: 'OLD', TDS_Next_Dash_Refresh: 'OLD', TDS_Dash_Pass: 'OLD' }, globals);
  let vars = Object.assign({ dash_view: 'scene' }, locals), last;
  for (const s of ['Dashboard.js', 'Menu_Options.js', 'Dashboard_Scene.js']) {
    const { sandbox, store } = createSandbox({ serialMode: true, nowMs: (at(10) + 60) * 1000, files, globals: g, locals: vars });
    runScript(path.join(ROOT, s), sandbox, store);
    assert(!store.runError, s + JSON.stringify(store.runError));
    vars = Object.assign({}, vars, store.locals); last = store;
    last.flashes = (last.flashes || []).concat(store.flashLog);
  }
  const scene = vars.scene_json ? JSON.parse(vars.scene_json) : null;
  const nodes = [];
  (function walk(n) { if (n) { nodes.push(n); (n.children || []).forEach(walk); } })(scene && scene.root);
  return { scene, nodes, vars, store: last, text: nodes.filter((n) => n.type === 'Text').map((n) => n.text).join('\n'),
    commands: nodes.filter((n) => n.eventHandlers).map((n) => n.eventHandlers.handlers[0].actions.map((a) => a.command || a.type).join('+')) };
}

const tests = {
  'the scene is a full screen with one id for each component': () => {
    const r = open([leg('Gym', 11), leg('Shop', 14)]);
    assert.equal(r.scene.defaultDisplayMode, 'Fullscreen');
    assert.equal(new Set(r.nodes.map((n) => n.id)).size, r.nodes.length);
    assert(r.nodes.every((n) => n.id && n.type));
  },
  'every trip has a card, without the line limit and on every day': () => {
    const legs = [];
    for (let i = 0; i < 12; i++) legs.push(leg('Trip' + i, 11 + (i % 4) * 2, 28 + Math.floor(i / 4)));
    const r = open(legs);
    for (let i = 0; i < 12; i++) assert.match(r.text, new RegExp('Trip' + i + '$', 'm'));
    assert.match(r.text, /^Today$/m);
    assert.match(r.text, /^Tue 29 Dec$/m);
    assert.match(r.text, /^Wed 30 Dec$/m);
  },
  'a card shows the time, the mode and the arrival': () => assert.match(open([leg('Gym', 11)]).text, /^11:00 🚶 Gym\nArrives 11:30/m),
  'a late trip has a warning colour': () => {
    const r = open([leg('Gym', 11, 28, { latenessMins: 12 }), leg('Shop', 14)]);
    const colour = (id) => r.nodes.find((n) => n.id === id).modifiers.find((m) => m.type === 'Background').color;
    assert.match(r.text, /Late 12m/);
    assert.equal(colour('trip_0'), 'errorContainer');
    assert.notEqual(colour('trip_1'), 'errorContainer');
  },
  'the battery and its warning are shown': () => {
    const r = open([leg('Visit', 11, 28, { mode: 'DRIVE', distanceMiles: 200 })], { Car_Battery: '20' });
    assert.match(r.text, /20% now, \d+\+?% needed/);
    assert.match(r.text, /charge/);
  },
  'an interim plan has a notice and no needed charge': () => {
    const pass = String(at(10));
    const r = open([leg('Gym', 11, 28, { passId: pass })], { TDS_Open_Pass: pass });
    assert.match(r.text, /first trips only/);
    assert.doesNotMatch(r.text, /needed/);
  },
  'a stopped simulation has a notice': () => assert.match(open([leg('Gym', 11)], { TDS_Lateness_Halt: 'true' }).text, /Resolve lateness/),
  'a day without trips': () => assert.match(open([]).text, /No upcoming trips/),
  'every useful action is a button that closes the scene': () => {
    const r = open([leg('Gym', 11)], { TDS_Dash_Buttons: 'TDS_Depart,TDS_Drive' });
    assert.deepEqual(r.commands.filter((c) => !/^TDS_Trip/.test(c)), ['TDS_Depart+DismissLayout', 'TDS_Delay+DismissLayout', 'TDS_Drive+DismissLayout', 'TDS_Sync+DismissLayout', 'DismissLayout']);
    assert.doesNotMatch(r.vars.menu_options, /Depart/); // the list, used when the scene fails, stays as it was
  },
  'text from the calendar cannot change the layout': () => {
    const r = open([leg('A "b" \\ {c}\n%Home_Coords @{key} 100% done', 11)]);
    assert.match(r.text, /A "b"/);
    assert.match(r.text, /100% done/);
    assert.doesNotMatch(r.vars.scene_json, /%[A-Za-z]|[^@]@\{/);
  },
  'the scene does not change the state of the notification': () => {
    const g = open([leg('Gym', 11, 28, { passId: '5' })], { TDS_Open_Pass: '5' }).store.globals;
    assert.deepEqual([g.TDS_Dash_Buttons, g.TDS_Next_Dash_Refresh, g.TDS_Dash_Pass], ['OLD', 'OLD', 'OLD']);
  },
  'without trip data there is no scene, and the log has the reason': () => {
    const { sandbox, store } = createSandbox({ serialMode: true, locals: { ui_trips: '%ui_trips' }, globals: {}, files: {} });
    runScript(path.join(ROOT, 'Dashboard_Scene.js'), sandbox, store);
    assert.equal(store.locals.scene_json, '');
    assert.equal(JSON.parse(store.flashLog[0]).code, 'SCENE_BUILD_FAILED');
  },
  'the project shows the scene and keeps the list as the fallback': () => {
    const src = fs.readFileSync(path.join(ROOT, 'tasker', 'build_project.py'), 'utf8');
    const order = ['script("Dashboard.js")', 'script("Menu_Options.js")', 'script("Dashboard_Scene.js")', 'show_scene("%scene_json")', 'dialog,'].map((s) => src.lastIndexOf(s));
    assert(order.every((p, i) => p > 0 && (i === 0 || p > order[i - 1])), order.join());
  }
};
let failed = 0;
Object.keys(tests).forEach((n) => { try { tests[n](); console.log('PASS: ' + n); } catch (e) { failed++; console.log('FAIL: ' + n + ' - ' + e.message.slice(0, 600)); } });
process.exit(failed ? 1 : 0);
