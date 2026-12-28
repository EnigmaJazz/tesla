// Battery_Logger: readings from the car become drive, wait and charge records.
process.env.TZ = 'Europe/London';
const assert = require('node:assert/strict');
const path = require('node:path');
const { createSandbox } = require('./mock_tasker');
const { runScript } = require('./runner');
const FILE = 'Tasker/Tesla/Data/TDS_Battery_Log.json';
const T = 1798441424;
const HOME = '52.111111,-2.222222', WORK = '52.333333,-1.444444';

function phone(raw) {
  const p = { raw, parkedAt: '', codes: [], store: null };
  // min, battery, odometer, options
  p.read = (min, battery, odometer, o = {}) => {
    const locals = { usable_battery_level: String(battery), odometer: String(odometer), outside_temp: '6', sentry_mode: 'false',
      climate_on: 'false', charging_state: 'Disconnected', charge_energy_added: '0', ...o.locals };
    if (o.parkedMin !== undefined) p.parkedAt = String(T + o.parkedMin * 60);
    const { sandbox, store } = createSandbox({ nowMs: (T + min * 60) * 1000, locals,
      globals: { Car_Loc: o.at || HOME, Car_Connected: o.inCar ? 'true' : 'false', Car_Parked_At: p.parkedAt },
      files: p.raw ? { [FILE]: p.raw } : {} });
    runScript(path.resolve(__dirname, '..', 'Battery_Logger.js'), sandbox, store);
    assert(!store.runError, JSON.stringify(store.runError));
    p.raw = store.files[FILE]; p.store = store;
    p.events = store.flashLog.map((l) => JSON.parse(typeof l === 'string' ? l : l.msg || l.text));
    p.log = p.raw ? JSON.parse(p.raw) : null;
    return p;
  };
  p.kinds = () => p.log.records.map((r) => r.kind);
  return p;
}
const on = { locals: { sentry_mode: 'true' } };
const plugged = (energy, state) => ({ locals: { charging_state: state || 'Charging', charge_energy_added: String(energy) } });

// One drive with a sync in the middle and one at arrival, then a wait with Sentry on.
let p = phone().read(0, 80, 1000).read(60, 80, 1000, { inCar: true });
assert.deepEqual(p.kinds(), ['wait']);
p.read(61, 80, 1000.1, { inCar: true });
assert.deepEqual(p.kinds(), ['wait'], 'a sync at the edge of the home area is not a drive');
p.read(80, 77, 1012, { inCar: true }).read(82, 77, 1012.2, { inCar: true }).read(100, 74, 1022, { inCar: true, at: WORK });
assert.deepEqual(p.kinds(), ['wait', 'drive'], 'syncs do not divide a drive');
let d = p.log.records[1];
assert.deepEqual([d.start, d.end, d.used, d.distance, d.from, d.to], [T + 3600, T + 6000, 6, 22, '52.1111,-2.2222', '52.3333,-1.4444']);
p.read(160, 74, 1022.1, { at: WORK, parkedMin: 101, ...on }).read(400, 72, 1022.1, { at: WORK, ...on }).read(500, 71, 1022.1, { at: WORK, inCar: true });
let w = p.log.records[2];
assert.deepEqual([w.kind, w.used, w.sentryOn, w.sentryOff, w.reads], ['wait', 3, 2, 0, 3], 'Sentry off with the user in the car does not count');
assert.equal(w.tempSum / w.tempCount, 6);

// The next drive is a new record. A place without an arrival sync gives a drive that knows its stop.
p.read(520, 68, 1032, { inCar: true, at: WORK });
assert.equal(p.kinds().length, 4);
p.read(700, 65, 1040, { inCar: true, parkedMin: 540 });
assert.equal(p.log.records[3].parkedSecs, 160 * 60);
p.read(720, 63, 1048, { inCar: true });
assert.equal(p.kinds().length, 5, 'a drive after a stop is a new drive');

// Charging and a plugged-in wait give no wait record; the drives around them stay valid.
p = phone().read(0, 50, 100, { inCar: true }).read(30, 46, 115, { ...plugged(0, 'Charging') });
assert.deepEqual(p.kinds(), ['drive']);
p.read(90, 60, 115, plugged(9)).read(600, 80, 115, plugged(22, 'Complete')).read(700, 80, 115, plugged(22, 'Complete'));
assert.deepEqual(p.kinds(), ['drive', 'charge']);
p.read(710, 80, 115, { inCar: true, locals: { charge_energy_added: '22' } }).read(740, 75, 130, { inCar: true, locals: { charge_energy_added: '22' } });
assert.deepEqual(p.kinds(), ['drive', 'charge', 'drive']);
p.read(780, 90, 131, { inCar: true, locals: { charge_energy_added: '40' } });
assert.equal(p.kinds()[3], 'charge', 'a charge on the way is not a part of the drive');

// The car did not answer: the variable names stay, and nothing changes.
let before = p.raw;
p.read(800, '%usable_battery_level', '%odometer');
assert.equal(p.raw, before);
assert.equal(p.events[0].code, 'BATTERY_READING_MISSING');
p.read(810, 88, 90);
assert.equal(p.events[0].code, 'BATTERY_READING_REJECTED');
assert.equal(p.log.last.odometer, 90, 'the next interval starts at the new value');

// A damaged file is kept, and a new log starts.
p = phone('{bad').read(0, 80, 1000);
assert.equal(p.store.files['Tasker/Tesla/Data/TDS_Battery_Log_Corrupt.json'], '{bad');
assert.equal(p.log.records.length, 0);

// The report comes once a week, and repeats without change until the next one.
const DAY = 1440;
p = phone().read(0, 80, 1000, on).read(DAY, 76, 1000, on).read(DAY + 1, 76, 1000, { inCar: true }).read(DAY + 60, 61, 1050, { inCar: true });
assert(!p.events.some((e) => e.code === 'BATTERY_USE_REPORT'));
p.read(7 * DAY, 61, 1050, { parkedMin: DAY + 61 });
let report = p.events.find((e) => e.code === 'BATTERY_USE_REPORT').details;
assert.deepEqual([report.drives, report.drivePctPer100, report.presentPctPer100], [1, 30, 30.3]);
assert.deepEqual([report.sentryOnDays, report.sentryOnPctPerDay], [1, 4]);
p.read(7 * DAY + 1, 61, 1050, { inCar: true }).read(7 * DAY + 60, 41, 1090, { inCar: true });
assert.deepEqual(p.events.find((e) => e.code === 'BATTERY_USE_REPORT').details, report, 'one trip does not change the report');

// The log lines hold no place, level or distance.
const lines = JSON.stringify(p.events);
['52.1', '-2.2', '1090', '"battery"'].forEach((s) => assert.equal(lines.indexOf(s), -1, s));

// Old records go.
p.read(200 * DAY, 41, 1090);
assert.equal(p.log.records.length, 1);
console.log('PASS: battery readings become drive, wait and charge records');
