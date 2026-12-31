// The notification shows the next trip with all its steps. A tap on a trip in the scene opens
// its changes, and a change goes to the event by its id. Specs: odd/tasks/trip-changes.md.
process.env.TZ = 'Europe/London';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { createSandbox } = require('./mock_tasker');
const { runScript } = require('./runner');

const ROOT = path.join(__dirname, '..');
const DATA = 'Tasker/Tesla/Data/';
const HOME = '51.9,-2.1', AWAY = '53.3,-3.1';
const at = (h, m, d) => new Date(2026, 11, d || 28, h, m || 0).getTime() / 1000;
const id = (name) => name.toLowerCase() + '_' + at(12).toString(36);
const event = (name, h, extra) => Object.assign({ id: id(name), title: name, desc: '', start: at(h), end: at(h + 1), loc: name + ' Street 1', coords: AWAY }, extra);
const leg = (name, h, m, extra) => Object.assign({ targetEventId: id(name), targetTitle: name, targetCoords: AWAY, mode: 'WALK', departUnix: at(h, m),
  arriveUnix: at(h, m) + 1500, durationSecs: 1500, distanceMiles: 1.24, pitstopState: 'false', bufferMins: 30 }, extra);

function files(legs, events, overrides) {
  return { [DATA + 'TDS_Run_Manifest.json']: JSON.stringify({ schemaVersion: 2, state: 'committed', activeGeneration: 'gen:1700000000:ab12', itineraryPath: DATA + 'i.json', eventsPath: DATA + 'e.json' }),
    [DATA + 'i.json']: JSON.stringify(legs), [DATA + 'e.json']: JSON.stringify(events || []),
    [DATA + 'TDS_Overrides.json']: JSON.stringify({ schemaVersion: 2, eventOverrides: overrides || {} }) };
}
function run(script, f, locals, globals) {
  const { sandbox, store } = createSandbox({ serialMode: true, nowMs: at(10) * 1000, files: f, locals: locals || {},
    globals: Object.assign({ Home_Coords: HOME, TDS_Return_Coords: HOME, User_Loc: HOME, Car_Loc: HOME, Car_Connected: 'false', Max_Range: '300', Car_Battery: '80', Current_Status: 'Idle' }, globals) });
  runScript(path.join(ROOT, script), sandbox, store);
  assert(!store.runError, script + JSON.stringify(store.runError));
  return store;
}
const notification = (legs, events) => run('Dashboard.js', files(legs, events)).locals.ui_sub;
function scene(command, legs, events, overrides) {
  const f = files(legs, events, overrides);
  let vars = { dash_view: 'scene', command_text: command }, log = [];
  ['Dashboard.js', 'Menu_Options.js', 'Dashboard_Scene.js'].forEach((s) => { const st = run(s, f, vars); vars = Object.assign({}, vars, st.locals); log = log.concat(st.flashLog); });
  assert.deepEqual(log, []);
  const json = JSON.parse(vars.scene_json), nodes = [];
  (function walk(n) { nodes.push(n); (n.children || []).forEach(walk); })(json.root);
  assert.equal(new Set(nodes.map((n) => n.id)).size, nodes.length);
  const taps = {};
  nodes.filter((n) => n.eventHandlers).forEach((n) => { taps[(n.children || []).map((c) => c.text)[0]] = n.eventHandlers.handlers[0].actions.map((a) => a.command || a.type).join('+'); });
  return { json, taps, text: nodes.filter((n) => n.type === 'Text').map((n) => n.text).join('\n') };
}
const change = (key, name) => 'TDS_Change|' + key + '|' + id(name) + '+DismissLayout';

const tests = {
  'S1 only the next trip is on the notification': () => {
    const s = notification([leg('Gym', 11), leg('Shop', 14), leg('Party', 11, 0, { departUnix: at(11, 0, 29) })]);
    assert.match(s, /➡️ \[Today\] 11:00 🚶 to Gym/);
    assert.doesNotMatch(s, /Shop|Party/);
    assert.match(s, /Current: 80%/);
  },
  'S1 steps with a short stay between them are one trip': () => {
    const s = notification([leg('Post', 11), leg('Bank', 12, 10), leg('Shop', 13, 21)]); // stays of 45 and 46 minutes
    assert.match(s, /to Post\n[^]*to Bank\n/);
    assert.doesNotMatch(s, /Shop/);
  },
  'S1 a trip on a later day shows its day': () => assert.match(notification([leg('Gym', 11, 0, { departUnix: at(11, 0, 30), arriveUnix: at(11, 25, 30) })]), /\[Wed\] 11:00/),
  'S2 a step shows its arrival, travel time, distance, start and address': () => {
    const s = notification([leg('Gym', 11, 20)], [event('Gym', 12)]);
    assert.match(s, /Arrives 11:45 \(25 min, 1\.2 mi\), starts 12:00\n/);
    assert.match(s, /📍 Gym Street 1\n/);
  },
  'S2 a return has no start time and no address': () => assert.doesNotMatch(notification([leg('Home', 11, 0, { targetEventId: 'EOD_' + id('Gym') })], [event('Gym', 12)]), /starts|📍/),
  'S2 a transit step shows its connections': () => assert.match(notification([leg('Gym', 11, 0, { mode: 'TRANSIT', transitStepsRaw: 'Bus 7 at 11:05\nTrain at 11:15' })]), /Bus 7 at 11:05\n +Train at 11:15/),
  'S2 a route from the cache has no connections, and its marker does not show': () => {
    const legs = [leg('Gym', 11, 0, { mode: 'TRANSIT', transitStepsRaw: '⚡ Resolved via L1' })];
    assert.doesNotMatch(notification(legs), /Resolved/);
    assert.doesNotMatch(scene('TDS_Trip|' + id('Gym'), legs, [event('Gym', 12)]).text, /Resolved/);
  },
  'S1 S2 long connections do not hide a later step or the battery': () => {
    const bus = Array.from({ length: 12 }, (x, n) => 'Bus ' + n).join('\n');
    const s = notification([leg('Post', 11, 0, { mode: 'TRANSIT', transitStepsRaw: bus }), leg('Bank', 11, 40)], [event('Post', 11), event('Bank', 12)]);
    assert.match(s, /to Post\n[^]*to Bank\n[^]*tap to see the connections\n[^]*Current: 80%/);
    assert.doesNotMatch(s, /Bus/);
  },
  'S3 a tap on a card opens the event that the trip serves': () => {
    const card = (evId, title) => scene('TDS_Menu', [leg(title, 11, 0, { targetEventId: evId })]).taps['11:00 🚶 ' + title];
    const open = 'TDS_Trip|' + id('Gym') + '+DismissLayout';
    assert.deepEqual(['', 'PRK_', 'REC_EV_', 'REC_PIT_', 'PIT_', 'PRK_PIT_'].map((p) => card(p + id('Gym'), 'X')), [open, open, open, open, open, open]);
    ['EOD_' + id('Gym'), 'EOD_FINAL_' + id('Gym'), 'REC_EOD_FINAL', 'REC_BND_' + id('Gym'), 'PRK_EOD_' + id('Gym'), 'MANUAL_RETURN'].forEach((e) => assert.equal(card(e, 'X'), undefined, e));
  },
  'S3 S4 the trip screen shows the details and the changes': () => {
    const r = scene('TDS_Trip|' + id('Gym'), [leg('Post', 10, 30), leg('Gym', 11, 20)], [event('Post', 11), event('Gym', 12)]);
    assert.match(r.text, /Gym/); assert.match(r.text, /Gym Street 1/); assert.match(r.text, /starts 12:00/); assert.doesNotMatch(r.text, /Post/);
    assert.deepEqual(r.taps, { '🚆 Transit': change('Forced_Transit', 'Gym'), '🚕 Lift': change('Forced_Lifts', 'Gym'), '🚗 Drive': change('Forced_Drives', 'Gym'),
      '🏠 Add Pitstop': change('Forced_Pitstops', 'Gym'), '⏭️ Skip Trip': change('Skipped_Events', 'Gym'), 'Back': 'TDS_Menu+DismissLayout', 'Close': 'DismissLayout' });
  },
  'S4 a change that is set shows as Undo': () => {
    const r = scene('TDS_Trip|' + id('Gym'), [leg('Gym', 11, 0, { mode: 'LIFT' })], [event('Gym', 12)], { [id('Gym')]: { mode: 'lift', pitstop: 'skipped' } });
    assert.equal(r.taps['↩️ Undo Lift'], change('Forced_Lifts', 'Gym'));
    assert.equal(r.taps['🚕 Lift'], undefined);
    assert.equal(r.taps['🚶 Walk'], change('Forced_Walks', 'Gym'));
    assert.equal(r.taps['↩️ Undo No Pitstop'], change('Skipped_Pitstops', 'Gym'));
    const chain = scene('TDS_Trip|' + id('Gym'), [leg('Gym', 11, 0, { mode: 'DRIVE' })], [], { [id('Gym')]: { mode: 'drive_chain' } });
    assert.equal(chain.taps['↩️ Undo Drive'], change('Forced_Drive_Chains', 'Gym'));
  },
  'S4 a planned break can be removed, and a parked trip counts as a drive': () => {
    const r = scene('TDS_Trip|' + id('Gym'), [leg('Home', 10, 30, { targetEventId: 'PIT_' + id('Gym') }), leg('Parking: Gym', 11, 0, { targetEventId: 'PRK_' + id('Gym'), mode: 'DRIVE' }), leg('Gym', 11, 26)], [event('Gym', 12)]);
    assert.equal(r.taps['🏠 No Pitstop'], change('Skipped_Pitstops', 'Gym'));
    assert.equal(r.taps['🚗 Drive'], undefined);
    assert.equal(r.taps['🚶 Walk'], change('Forced_Walks', 'Gym'));
  },
  'S4 the arrival at a stay cannot be skipped, and a parked car has no Drive': () => {
    const e = id('Hotel') + '_IN';
    const r = scene('TDS_Trip|' + e, [leg('Hotel', 11, 0, { targetEventId: e, carParked: true })], [event('Hotel', 12, { id: e })]);
    assert(!Object.keys(r.taps).some((k) => /Skip|Drive/.test(k)));
    assert.equal(r.taps['🚕 Lift'], 'TDS_Change|Forced_Lifts|' + e + '+DismissLayout');
  },
  'S5 a skipped trip is listed and can be restored': () => {
    const ev = [event('Gym', 12), event('Old', 8)], skip = { [id('Gym')]: { skip: true }, old_x: { skip: true } };
    const r = scene('TDS_Menu', [leg('Shop', 14)], ev, skip);
    assert.equal(r.taps['12:00 Gym'], 'TDS_Trip|' + id('Gym') + '+DismissLayout');
    assert.doesNotMatch(r.text, /Old/);
    assert.deepEqual(Object.keys(scene('TDS_Trip|' + id('Gym'), [leg('Shop', 14)], ev, skip).taps), ['↩️ Restore Trip', 'Back', 'Close']);
  },
  'S6 a trip that left the plan has a message and no changes': () => {
    const r = scene('TDS_Trip|' + id('Gone'), [leg('Shop', 14)], []);
    assert.match(r.text, /not in the plan/);
    assert.deepEqual(Object.keys(r.taps), ['Back', 'Close']);
  },
  'S6 the injector changes the event by its id': () => {
    const inject = (p1, legs, ev, key) => run('Override_Injector.js', files(legs, ev), { par1: p1, par2: key || 'Forced_Lifts' }).locals;
    const legs = [leg('Post', 10), leg('Parking', 11, 0, { targetEventId: 'PRK_' + id('Gym'), targetCoords: '53.2,-3.0' }), leg('Gym', 12)];
    legs[0].targetCoords = '52,-2';
    const p = JSON.parse(inject(id('Gym'), legs, []).par2);
    assert.deepEqual([p.targetId, p.origCoords, p.destCoords, p.baseCmd], [id('Gym'), '52,-2', AWAY, 'LIFT']);
    assert.equal(JSON.parse(inject('0', legs, []).par2).targetId, id('Post')); // the buttons still use the position
    const digits = '7gym_' + at(12).toString(36);
    assert.equal(JSON.parse(inject(digits, [legs[0], leg('Gym', 12, 0, { targetEventId: digits })], []).par2).targetId, digits);
    assert.equal(JSON.parse(inject(id('Gym'), [legs[0]], [event('Gym', 12)], 'Skipped_Events').par2).targetId, id('Gym'));
    const gone = inject(id('Gone'), legs, []);
    assert.equal(gone.do_engine_rerun, 'false');
    assert.equal(gone.par1, id('Gone'));
  },
  'S7 the menu can undo a chosen drive': () => {
    const f = files([leg('Gym', 11, 0, { mode: 'DRIVE' })], [], { [id('Gym')]: { mode: 'drive' } });
    assert.match(run('Menu_Options.js', f).locals.menu_options, /Undo Drive/);
  },
  'the project opens the trip screen and applies a change': () => {
    const src = fs.readFileSync(path.join(ROOT, 'tasker', 'build_project.py'), 'utf8');
    assert.match(src, /"TDS_Menu\/TDS_Trip\|\*"/);
    assert.match(src, /"TDS_Change\|\*"/);
  }
};
let failed = 0;
Object.keys(tests).forEach((n) => { try { tests[n](); console.log('PASS: ' + n); } catch (e) { failed++; console.log('FAIL: ' + n + ' - ' + String(e.message).slice(0, 700)); } });
process.exit(failed ? 1 : 0);
