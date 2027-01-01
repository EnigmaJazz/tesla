// A car away from base comes back: after an unplanned trip, from a logged stop
// and on a day without events. A walk with the car at base makes no return.
process.env.TZ = 'Europe/London';
const assert = require('node:assert/strict');
const path = require('node:path');
const { createSandbox } = require('./mock_tasker');
const { runScript } = require('./runner');

const DATA = 'Tasker/Tesla/Data/';
const GEN = 'gen:1798207200:ab12';
const at = (d, h) => Date.UTC(2026, 11, d, h) / 1000;
const HOME = '51.9,-2.1', AWAY = '52.1,-2.3', OFFICE = '51.94,-2.02';
const NOW = at(25, 14);
const workId = 'w1_' + at(29, 9).toString(36) + '_IN';
const WORK = { id: workId, title: 'Start: Work', desc: '', start: at(29, 9), end: at(29, 9) + 60, deadline: at(29, 17), loc: 'office', coords: OFFICE };
const DROP = { id: 'd1_' + at(29, 8).toString(36), title: 'Drop #dropin', desc: '', start: at(29, 8), end: at(29, 8) + 900, duration: 900, isDropin: true, loc: 'shop', coords: '51.915,-2.08' };
const STOP = [at(25, 13), at(25, 17), AWAY, 'false', 'Stop', 'Temp'].join('~');

function rows(events, o) {
  const files = {
    [DATA + 'TDS_Run_Manifest.json']: JSON.stringify({ schemaVersion: 2, state: 'committed', activeGeneration: GEN, eventsPath: DATA + 'e.json', masterPath: DATA + 'm.json', itineraryPath: DATA + 'i.json' }),
    [DATA + 'e.json']: JSON.stringify(events), [DATA + 'm.json']: JSON.stringify(events), [DATA + 'i.json']: JSON.stringify(o.itinerary || []),
    [DATA + 'TDS_Trip_State.json']: JSON.stringify({ schemaVersion: 1, revision: 0, trips: {}, stops: {}, manualSessions: {} }),
    [DATA + 'TDS_Base_Geocodes.txt']: o.bases || '',
    [DATA + 'TDS_Overrides.json']: JSON.stringify(o.overrides || {})
  };
  const loc = o.loc || AWAY, car = o.car || AWAY, now = o.now || NOW;
  const { sandbox, store } = createSandbox({ files, nowMs: now * 1000, serialMode: true,
    locals: { idx: '1', virtual_loc: loc, vcar_loc: car, virtual_time: String(now), tds_pass_id: 'p1' },
    globals: { TDS_Active_Generation: GEN, Home_Coords: HOME, User_Loc: loc, Car_Loc: car, User_At_Base: o.atBase || 'false', Car_Connected: o.paired || 'false', Current_Status: o.status || 'Idle', Active_Geo_Latch: o.latch || '', Departure_Buffer_Mins: '5', Arrival_Buffer_Mins: '5', Max_Walk_Meters: '8046' } });
  const p = path.resolve(__dirname, '..', 'Sandbox_Engine.js');
  sandbox.__currentScriptPath = p;
  runScript(p, sandbox, store);
  assert(!store.runError, JSON.stringify(store.runError));
  assert(!store.flashLog.some((l) => /SANDBOX_CRASH/.test(l)), store.flashLog.join('\n'));
  const r = JSON.parse(store.locals.block_queue).rows;
  Object.defineProperty(r, 'store', { value: store }); // not enumerable: some tests compare the rows
  return r;
}
// An overnight pick-up: starts at 19:00 on the 24th, ends at 09:00 on the 25th.
const pickId = 'p1_' + at(24, 19).toString(36);
const PICK_BASE = [at(24, 19), at(25, 9), AWAY, 'false', 'Pick up', 'far', pickId].join('~');
const pickMark = (suffix, start) => ({ id: pickId + suffix, title: 'Pick up', desc: '', start: start, end: start + 60, deadline: at(25, 9), loc: 'far', coords: AWAY });
const PICK_IN = pickMark('_IN', at(24, 19)), PICK_OUT = pickMark('_OUT', at(25, 9) - 60);
const OLD_PLAN = [{ targetEventId: workId, targetTitle: 'Work', targetCoords: OFFICE, mode: 'DRIVE', departUnix: at(29, 8), arriveUnix: at(29, 9), durationSecs: 900 }];

function assertHome(r, leaveUnix) {
  assert.equal(r.length, 1);
  assert.equal(r[0].rowType, 'EOD_RETURN');
  assert.equal(r[0].coords, HOME);
  if (leaveUnix) assert.equal(r[0].apiTimeUnix, leaveUnix);
}

const DINNER = { id: 'dn_' + at(25, 17).toString(36), title: 'Dinner', desc: '', start: at(25, 17), end: at(25, 19), loc: 'office', coords: OFFICE };
const NEAR_HOME = '51.9054,-2.1', WALK_PATH = '51.965,-2.02', CAR_PARK = '51.96,-2.02';
// The plan that an earlier pass made: walk to the car now. It gives the status "Walking".
const LEAVE_NOW = [{ targetEventId: 'REC_EV_' + DINNER.id, targetTitle: 'Car', targetCoords: HOME, mode: 'WALK', departUnix: NOW - 60, arriveUnix: NOW + 400, durationSecs: 460 }];
function assertWaits(r, first) {
  assert.equal(r[0].title, first);
  r.filter((x) => x.rowType === 'RECOVERY' || x.rowType === 'EVENT').forEach((x) => {
    assert.equal(x.departurePolicy, 'JIT', x.title);
    assert(x.apiTimeUnix > at(25, 16) && x.apiTimeUnix < at(25, 17), x.title + ' ' + x.apiTimeUnix);
  });
}

// The user is at an event that ended at 10:45. The plan made during the event drives home at its end.
const ENDED_LATCH = 'MEET~v1_' + at(25, 9).toString(36);
const HOME_PLAN = [{ targetEventId: 'PIT_' + DINNER.id, targetTitle: 'Home', targetCoords: HOME, mode: 'DRIVE', pitstopState: 'forced', departUnix: at(25, 10.75), arriveUnix: at(25, 11.25), durationSecs: 1800 }];

const tests = {
  'on a walk with the car at home, the next event does not start now': () => assertWaits(rows([DINNER], { loc: NEAR_HOME, car: HOME }), 'Car'),
  'on a walk from a parked car, the next event does not start now': () => assertWaits(rows([Object.assign({}, DINNER)], { now: at(25, 14.5), loc: WALK_PATH, car: CAR_PARK }), 'Car'),
  'next to the parked car, the next event does not start now': () => assertWaits(rows([DINNER], { now: at(25, 14.5), loc: CAR_PARK, car: CAR_PARK }), 'Dinner'),
  'an earlier plan to leave now does not repeat itself': () => assertWaits(rows([DINNER], { loc: NEAR_HOME, car: HOME, itinerary: LEAVE_NOW }), 'Car'),
  'in the car, the drive to the next event starts at once': () => {
    const r = rows([DINNER], { now: at(25, 14.5), loc: CAR_PARK, car: CAR_PARK, paired: 'true' });
    assert.equal(r[0].departurePolicy, 'ASAP');
  },
  'on a walk, a drop-in today waits for its calendar time': () => {
    const drop = { id: 'ds_' + at(25, 17).toString(36), title: 'Shop #dropin', desc: '', start: at(25, 17), end: at(25, 17.5), duration: 1800, isDropin: true, loc: 'office', coords: OFFICE };
    [[drop], [drop, WORK]].forEach((events) => {
      const car = rows(events, { loc: NEAR_HOME, car: HOME })[0];
      assert.equal(car.departurePolicy, 'JIT');
      assert(car.apiTimeUnix > at(25, 16) && car.apiTimeUnix < at(25, 17), String(car.apiTimeUnix));
    });
  },
  'on a walk close to the event time, leave now': () => assert.equal(rows([DINNER], { now: at(25, 17) - 900, loc: NEAR_HOME, car: HOME })[0].departurePolicy, 'ASAP'),
  'on foot with the car away from home, the plan does not go home before a later event': () => {
    const r = rows([DINNER], { now: at(25, 13), loc: '52.103,-2.3', car: AWAY }).slice(0, 2);
    assert.deepEqual(r.map((x) => x.rowType), ['RECOVERY', 'EVENT']);
    r.forEach((x) => assert.equal(x.departurePolicy, 'JIT'));
  },
  'in the car away from home, the plan offers the break at home': () => {
    const r = rows([DINNER], { now: at(25, 13), loc: AWAY, car: AWAY, paired: 'true' });
    assert.equal(r[0].rowType, 'PITSTOP');
  },
  'after a late stay at an event, the plan goes home before an event hours later': () => {
    ['52.1005,-2.3', '52.103,-2.3'].forEach((loc) => {
      const r = rows([DINNER], { now: at(25, 11), loc: loc, car: AWAY, latch: ENDED_LATCH, status: 'Updating', itinerary: HOME_PLAN });
      const home = r.find((x) => x.rowType === 'PITSTOP');
      assert(home, r.map((x) => x.rowType).join());
      assert.equal(home.coords, HOME);
      assert.equal(home.mode, 'DRIVE');
    });
  },
  'after a late stay with the car at home, no drive home is planned': () => {
    const r = rows([DINNER], { now: at(25, 11), loc: NEAR_HOME, car: HOME, latch: ENDED_LATCH, status: 'Updating' });
    assert.equal(r.some((x) => x.rowType === 'PITSTOP'), false);
  },
  'the end of the event is forgotten when the car connects': () => {
    const r = rows([DINNER], { now: at(25, 11), paired: 'true', latch: ENDED_LATCH, status: 'Updating' });
    assert.equal(r.store.globals.Active_Geo_Latch, '');
  },
  'next to the parked car, a planned drive is not a lift': () => {
    const status = (o) => JSON.stringify(rows([DINNER], Object.assign({ now: at(25, 11), status: 'Updating', itinerary: HOME_PLAN }, o)).store.locals).match(/status[^A-Za-z]+([A-Za-z]+[^"\\\\]*)/)[1];
    assert.equal(status({}), 'Idle');
    assert.equal(status({ loc: '52.11,-2.3' }), 'Lift (Pitstop)');
    assert.equal(status({ paired: 'true' }), 'Driving (Pitstop)');
  },
  'at an event with another event later today, the break at home is not the end of the day': () => {
    const visit = { id: 'v1_' + at(25, 9).toString(36), title: 'Visit', desc: '', start: at(25, 9), end: at(25, 11), loc: 'far', coords: AWAY };
    const evening = { id: 'e1_' + at(25, 21).toString(36), title: 'Evening', desc: '', start: at(25, 21), end: at(25, 22), loc: 'office', coords: OFFICE };
    const r = rows([visit, evening], { now: at(25, 10) });
    const home = r.find((x) => x.coords === HOME);
    assert.equal(home.rowType, 'PITSTOP');
    assert.equal(home.pitstopState, 'forced');
    assert(home.apiTimeUnix >= at(25, 11), 'leaves when the visit ends');
  },
  'a return after midnight is the end of the day': () => {
    const morning = { id: 'm1_' + at(26, 11).toString(36), title: 'Morning', desc: '', start: at(26, 11), end: at(26, 12), loc: 'office', coords: OFFICE };
    const r = rows([morning], { now: at(26, 1), paired: 'true' });
    assert.equal(r[0].rowType, 'EOD_RETURN');
  },
  'an unplanned trip returns home before work next week': () => assertHome(rows([WORK], {})),
  'a logged stop returns home when the stop ends': () => assertHome(rows([WORK], { bases: STOP }), at(25, 17)),
  'a skipped pitstop does not cancel the overnight return': () => assertHome(rows([WORK], { overrides: { Skipped_Pitstops: workId } })),
  'a day without events returns the car home': () => assertHome(rows([], {})),
  'a logged stop without later events returns home when it ends': () => assertHome(rows([], { bases: STOP }), at(25, 17)),
  'a sync in the last minutes of an overnight stay starts at the stay, not at home': () => {
    const r = rows([WORK], { now: at(25, 9) - 60, atBase: 'true', bases: PICK_BASE, itinerary: OLD_PLAN });
    assertHome(r);
  },
  'a late departure from home still plans the drive to the stay': () => {
    const r = rows([Object.assign({}, PICK_IN, { desc: '#late' }), PICK_OUT, WORK], { now: at(24, 19) + 600, atBase: 'true', loc: HOME, car: HOME, bases: PICK_BASE, itinerary: OLD_PLAN });
    assert.equal(r[0].rowType, 'EVENT');
    assert.equal(r[0].coords, AWAY);
  },
  'parked near home, work on a later day does not leave today': () => {
    const r = rows([WORK], { loc: '51.9022,-2.1', car: '51.9022,-2.1' });
    assert.equal(r[0].rowType, 'EVENT');
    assert.equal(r[0].departurePolicy, 'JIT');
    assert(r[0].apiTimeUnix > at(29, 8), 'departs on the day of work');
  },
  'near home with the car at home, the walk to the car also waits': () => {
    const r = rows([WORK], { loc: '51.9022,-2.1', car: HOME }).slice(0, 2); // the return from work follows
    assert.deepEqual(r.map((x) => x.rowType), ['RECOVERY', 'EVENT']);
    r.forEach((x) => { assert.equal(x.departurePolicy, 'JIT'); assert(x.apiTimeUnix > at(29, 8), x.rowType); });
  },
  'away from home, a drop-in before work on a later day does not leave today': () => {
    // DROP is just before work, as on the way there.
    const r = rows([DROP, WORK], {});
    assertHome(r);
    assert.equal(r[0].apiTimeUnix < at(26, 0), true, 'goes home today');
  },
  'near home, a drop-in before work leaves on the day of work': () => {
    const r = rows([DROP, WORK], { loc: '51.9022,-2.1', car: '51.9022,-2.1' });
    assert.equal(r[0].evId, DROP.id);
    assert(r[0].apiTimeUnix > at(29, 7) && r[0].apiTimeUnix < at(29, 9), new Date(r[0].apiTimeUnix * 1000).toISOString());
  },
  'a walk with the car at home makes no return': () => assert.deepEqual(rows([], { loc: '51.906,-2.1', car: HOME }), []),
  'a day without events at home makes no travel': () => assert.deepEqual(rows([], { loc: HOME, car: HOME }), [])
};
let failed = 0;
Object.keys(tests).forEach((n) => { try { tests[n](); console.log('PASS: ' + n); } catch (e) { failed++; console.log('FAIL: ' + n + ' - ' + e.message); } });
process.exit(failed ? 1 : 0);
