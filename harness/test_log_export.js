// The exported log must hold no place, title, calendar, id or time of a trip.
process.env.TZ = 'Europe/London';
const assert = require('node:assert/strict');
const path = require('node:path');
const fs = require('node:fs');
const { createSandbox } = require('./mock_tasker');
const { runScript } = require('./runner');
const RAW = 'Tasker/Tesla/Data/TDS_Log.txt';
const OUT = 'Tasker/Tesla/Share/Sync_Log.txt';
const T = 1798441424;

function exportLog(text) {
  const { sandbox, store } = createSandbox({ nowMs: T * 1000, globals: {}, files: { [RAW]: text } });
  runScript(path.resolve(__dirname, '..', 'Log_Export.js'), sandbox, store);
  assert(!store.runError, JSON.stringify(store.runError));
  assert.deepEqual(store.flashLog, []);
  assert.equal(store.files[RAW], text, 'the private log does not change');
  return store.files[OUT];
}
const e = (sec, code, details, tripId, ts) => ({ timestamp: ts || T + sec, generationId: 'gen:1798441424:ab12', component: 'Compiler', severity: 'info', code, tripId: tripId || null, details });
const log = [
  e(0, 'SYNC_START'),
  e(5, 'CACHE_ENTRY_REJECTED', { reason: 'temp entry expired', key: '52.1111,-2.2222~~52.3333,-1.4444~~DRIVE' }),
  e(6, 'ZERO_DURATION_LEG_REJECTED', { apiType: 'DEPART', targetTitle: 'Secret Clinic', durationSecs: 1532, distanceMiles: 12.4, withheldSeconds: 0 }, 'ev_tqqzo0'),
  e(7, 'BANK_HOLIDAY_EVENT_KEPT', { calendar: 'someone@example.com' }, null, (T + 7) * 1000),
  e(8, 'FUTURE_TRIP_NOT_DUE', { planningDay: '2026-12-29', depUnix: 1798527000 }, 'ev_tqqzo0'),
  e(9, 'FILE_PARSE_FAILED', { path: 'x', reason: 'Unexpected token S, "Secret Cli"... is not valid JSON' }, 'other_tqrocc'),
  e(10, 'LIVE_BASE_OVERRIDES_LEGACY_ORIGIN', { userAtBase: 'true', oldItinLength: 9 }),
  e(11, 'NEW_CODE', { newField: 'Secret Clinic', mode: 'Secret Clinic', count: 'Secret Clinic', rows: 2 }),
  e(12, 'Secret Clinic', {}), 'plain Secret Clinic'
].map((x) => typeof x === 'string' ? x : JSON.stringify(x)).join('\n') + '\n';
const out = exportLog(log);
['Secret', 'Clinic', '52.1', '-2.2', 'example', 'tqqzo0', 'tqrocc', '2026', '17984', '17985', '1532', '12.4', 'userAtBase', 'newField']
  .forEach((s) => assert.equal(out.indexOf(s), -1, 'the export holds ' + s + '\n' + out));
const rows = out.trim().split('\n').map((l) => JSON.parse(l));
assert.equal(rows.length, 10);
assert.deepEqual(rows[1], { sec: 5, component: 'Compiler', severity: 'info', code: 'CACHE_ENTRY_REJECTED', reason: 'temp entry expired' });
assert.deepEqual([rows[2].trip, rows[4].trip, rows[5].trip], ['trip1', 'trip1', 'trip2']);
assert.equal(rows[3].sec, 7, 'a time in milliseconds');
assert.equal(rows[5].reason, 'Unexpected token S');
assert.equal(rows[7].rows, 2);
assert.deepEqual(JSON.parse(exportLog(JSON.stringify(e(0, 'BATTERY_USE_REPORT', { drives: 12, drivePctPer100: 36.5, distance: 412, from: '52.1,-2.2' })))),
  { sec: 0, component: 'Compiler', severity: 'info', code: 'BATTERY_USE_REPORT', drives: 12, drivePctPer100: 36.5 }, 'rates only');
assert.equal(exportLog(''), undefined, 'an empty log keeps the last export');
if (process.argv[2]) console.log(exportLog(fs.readFileSync(process.argv[2], 'utf8')));
console.log('PASS: the exported log holds no private values');
