// A long stay (office day) is two markers: <id>_IN and <id>_OUT, both with the
// end of the stay as deadline. An event inside the stay leaves in time for its
// start, and the end of the stay plans the return.
process.env.TZ = 'Europe/London';
const assert = require('node:assert/strict');
const path = require('node:path');
const { createSandbox } = require('./mock_tasker');
const { runScript } = require('./runner');

const DATA = 'Tasker/Tesla/Data/';
const GEN = 'gen:1798441200:ab12';
const at = (h, m) => Date.UTC(2026, 11, 28, h, m || 0) / 1000;
const OFFICE = '51.94,-2.02', BANK = '51.93,-2.07', HOME = '51.9,-2.1';
const id = (n, t) => n + '_' + t.toString(36);
const office = id('office', at(9)), lunch = id('lunch', at(12));
const IN = { id: office + '_IN', title: 'Start: Office', desc: '', start: at(9), end: at(9, 1), deadline: at(17), loc: 'office', coords: OFFICE };
const OUT = { id: office + '_OUT', title: 'End: Office', desc: '', start: at(16, 59), end: at(17), deadline: at(17), loc: 'office', coords: OFFICE };
const LUNCH = { id: lunch, title: 'Lunch', desc: '', start: at(12), end: at(13), loc: 'bank', coords: BANK };
const LATE = { id: id('late', at(19)), title: 'Late', desc: '', start: at(19), end: at(20), loc: 'bank', coords: BANK };

function run(name, events, itinerary, locals, globals, now, extraFiles) {
  const files = {
    [DATA + 'TDS_Run_Manifest.json']: JSON.stringify({ schemaVersion: 2, state: 'committed', activeGeneration: GEN, eventsPath: DATA + 'e.json', masterPath: DATA + 'm.json', itineraryPath: DATA + 'i.json' }),
    [DATA + 'e.json']: JSON.stringify(events), [DATA + 'm.json']: JSON.stringify(events), [DATA + 'i.json']: JSON.stringify(itinerary),
    [DATA + 'TDS_Trip_State.json']: JSON.stringify({ schemaVersion: 1, revision: 0, trips: {}, stops: {}, manualSessions: {} }),
    [DATA + 'TDS_Base_Geocodes.txt']: [at(9), at(17), OFFICE, 'false', 'Office', 'office', office].join('~')
  };
  Object.assign(files, extraFiles);
  const { sandbox, store } = createSandbox({ files, nowMs: now * 1000, serialMode: true, locals,
    globals: Object.assign({ TDS_Active_Generation: GEN, Home_Coords: HOME, Departure_Buffer_Mins: '5', Arrival_Buffer_Mins: '5', Max_Walk_Meters: '0' }, globals) });
  const p = path.resolve(__dirname, '..', name);
  sandbox.__currentScriptPath = p;
  runScript(p, sandbox, store);
  assert(!store.runError, JSON.stringify(store.runError));
  return store;
}
function compile(ev, extraRow, extraLegs, empty) {
  const row = Object.assign({ rowType: 'EVENT', title: ev.title, coords: ev.coords, mode: 'DRIVE', displayTime: ev.start, departTime: ev.end + 300, pitstopState: 'false', apiTimeType: 'DEPART', apiTimeUnix: at(9, 6), evId: ev.id, evLoc: ev.loc, engineLateMins: 0, currentLegStable: true, dropinStatusFlag: 'none', safeDesc: '', adHoc: [], routeDurationSecs: 600, routeDistanceMiles: 3, departurePolicy: 'ASAP', planningDay: '2026-12-28', originSource: 'CONFIRMED_LAST_DESTINATION' }, extraRow);
  const prior = [{ targetEventId: IN.id, targetTitle: 'Office', targetCoords: OFFICE, mode: 'DRIVE', passId: 'p1', departUnix: at(8, 40), arriveUnix: at(8, 55), durationSecs: 900, pitstopState: 'false' }].concat(extraLegs || []);
  const s = run('Compiler.js', [IN, LUNCH, OUT, LATE], empty ? [] : prior, { tds_pass_id: 'p1', virtual_time: String(at(9, 6)), virtual_loc: OFFICE, api_duration_secs: '600', api_distance_miles: '3',
    block_queue: JSON.stringify({ schemaVersion: 1, rows: [row], eof: false, skipIdxUntil: 0, stepConflict: null, notifications: [] }) }, {}, at(7));
  return JSON.parse(s.locals.par1).itinerary.find((l) => l.targetEventId === row.evId);
}

const tests = {
  'the end of a stay is not a trip, and is not reported as a missing route': () => {
    const reject = (from) => {
      const s = run('Compiler.js', [IN, OUT], [], { tds_pass_id: 'p1', virtual_time: String(at(9, 6)), virtual_loc: from,
        block_queue: JSON.stringify({ schemaVersion: 1, rows: [{ rowType: 'EVENT', title: 'Office', coords: OFFICE, mode: 'WALK', displayTime: OUT.start, departTime: OUT.end + 300, pitstopState: 'false', apiTimeType: 'DEPART', apiTimeUnix: at(9, 6), evId: OUT.id, evLoc: 'office', engineLateMins: 0, currentLegStable: true, dropinStatusFlag: 'none', safeDesc: '', adHoc: [], routeDurationSecs: null, routeDistanceMiles: null, departurePolicy: 'ASAP', planningDay: '2026-12-28', originSource: 'LIVE_LOCATION' }], eof: false, skipIdxUntil: 0, stepConflict: null, notifications: [] }) }, {}, at(7));
      assert.deepEqual(JSON.parse(s.locals.par1).itinerary, []);
      return s.flashLog.map((l) => JSON.parse(l)).filter((l) => /LEG_SKIPPED|LEG_REJECTED/.test(l.code)).map((l) => l.severity + ' ' + l.code);
    };
    assert.deepEqual(reject(OFFICE), ['info SAME_PLACE_LEG_SKIPPED']);
    assert.deepEqual(reject(HOME), ['warn ZERO_DURATION_LEG_REJECTED']);
  },
  'an event inside the stay leaves in time for its start': () => assert.equal(compile(LUNCH).departUnix, at(12) - 300 - 600),
  'an event after the stay leaves when the stay ends': () => assert.equal(compile(LATE).departUnix, at(17, 5)),
  'a return after lunch waits for the end of the stay': () => {
    const back = { targetEventId: 'PIT_' + OUT.id, targetTitle: 'Office', targetCoords: OFFICE, mode: 'DRIVE', passId: 'p1', departUnix: at(13, 5), arriveUnix: at(13, 15), durationSecs: 600, pitstopState: 'forced' };
    const home = compile(OUT, { rowType: 'EOD_RETURN', title: 'Home', coords: HOME, evId: 'EOD_FINAL_' + OUT.id, pitstopState: 'end_of_day', apiTimeUnix: at(17, 5), departTime: at(18, 5) }, [back]);
    assert.equal(home.departUnix, at(17, 5));
  },
  'a new pass at the office keeps the return at the end of the stay': () => {
    const home = compile(OUT, { rowType: 'EOD_RETURN', title: 'Home', coords: HOME, evId: 'EOD_FINAL_' + OUT.id, pitstopState: 'end_of_day', apiTimeUnix: at(17, 5), departTime: at(18, 5) }, null, true);
    assert.equal(home.departUnix, at(17, 5));
  },
  'a pitstop that is the first leg waits for the end of the event': () => {
    const home = compile(OUT, { rowType: 'PITSTOP', title: 'Home', coords: HOME, evId: 'PIT_' + LATE.id, pitstopState: 'forced', apiTimeUnix: at(13, 5), departTime: at(13, 15) }, null, true);
    assert.equal(home.departUnix, at(13, 5));
  },
  'a first leg on a later day leaves when the stay ends, not today': () => {
    const day = 86400;
    const s = run('Compiler.js', [OUT, LATE], [], { tds_pass_id: 'p1', virtual_time: String(at(17, 5)), virtual_loc: OFFICE, api_duration_secs: '600', api_distance_miles: '3',
      block_queue: JSON.stringify({ schemaVersion: 1, rows: [{ rowType: 'EVENT', title: 'Late', coords: BANK, mode: 'DRIVE', displayTime: LATE.start, departTime: LATE.end + 300, pitstopState: 'false', apiTimeType: 'DEPART', apiTimeUnix: at(17, 5), evId: LATE.id, evLoc: 'bank', engineLateMins: 0, currentLegStable: true, dropinStatusFlag: 'none', safeDesc: '', adHoc: [], routeDurationSecs: 600, routeDistanceMiles: 3, departurePolicy: 'ASAP', planningDay: '2026-12-28', originSource: 'LIVE_LOCATION' }], eof: false, skipIdxUntil: 0, stepConflict: null, notifications: [] }) }, {}, at(9) - 3 * day);
    assert.equal(JSON.parse(s.locals.par1).itinerary[0].departUnix, at(17, 5));
  },
  'a drop-in after a trip on an earlier day waits for its own day': () => {
    const day = 86400;
    const home = { targetEventId: 'EOD_x', targetTitle: 'Home', targetCoords: HOME, mode: 'DRIVE', passId: 'p1', departUnix: at(10) - 3 * day, arriveUnix: at(10, 15) - 3 * day, durationSecs: 900, pitstopState: 'end_of_day' };
    const row = (ev, unix, flag) => ({ rowType: 'EVENT', title: ev.title, coords: ev.coords, mode: 'DRIVE', displayTime: ev.start, departTime: ev.end + 300, pitstopState: 'false', apiTimeType: 'DEPART', apiTimeUnix: unix, evId: ev.id, evLoc: ev.loc, engineLateMins: 0, currentLegStable: true, dropinStatusFlag: flag, safeDesc: '', adHoc: [], routeDurationSecs: 600, routeDistanceMiles: 3, departurePolicy: 'ASAP', planningDay: '2026-12-28', originSource: 'LIVE_BASE' });
    const DROP = Object.assign({}, LUNCH, { isDropin: true, duration: 900 });
    const locals = (r) => ({ tds_pass_id: 'p1', virtual_time: String(at(12)), virtual_loc: HOME, api_duration_secs: '600', api_distance_miles: '3', block_queue: JSON.stringify({ schemaVersion: 1, rows: r, eof: false, skipIdxUntil: 0, stepConflict: null, notifications: [] }) });
    // The drop-in is held until the next leg, so compile the two legs in one context.
    const now = at(9) - 3 * day;
    const first = run('Compiler.js', [DROP, LATE], [home], locals([row(DROP, at(12), 'attached_dropin')]), {}, now);
    const pending = first.files[DATA + 'Pending_Compiler.json'];
    assert(JSON.parse(pending).length === 1);
    const second = run('Compiler.js', [DROP, LATE], [home], locals([row(LATE, at(12, 30), 'none')]), {}, now, { [DATA + 'Pending_Compiler.json']: pending });
    const legs = JSON.parse(second.locals.par1).itinerary.filter((l) => l.targetEventId !== 'EOD_x');
    assert.equal(legs.length, 2);
    legs.forEach((l) => assert(l.departUnix >= at(12), new Date(l.departUnix * 1000).toISOString()));
  },
  'the end of the stay plans the return home': () => {
    const s = run('Sandbox_Engine.js', [OUT], [], { idx: '1', virtual_loc: OFFICE, vcar_loc: OFFICE, virtual_time: String(at(10)), tds_pass_id: 'p1' },
      { User_Loc: OFFICE, Car_Loc: OFFICE, User_At_Base: 'true', Current_Status: 'At Office' }, at(10));
    const rows = JSON.parse(s.locals.block_queue).rows;
    assert.equal(rows[rows.length - 1].rowType, 'EOD_RETURN');
    assert.equal(rows[rows.length - 1].coords, HOME);
  }
};
let failed = 0;
Object.keys(tests).forEach((n) => { try { tests[n](); console.log('PASS: ' + n); } catch (e) { failed++; console.log('FAIL: ' + n + ' - ' + e.message); } });
process.exit(failed ? 1 : 0);
