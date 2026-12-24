// Repeated planning passes: a replan replaces the previous plan, an aborted
// drop-in chain does not lead the next pass, repeated publish failures keep the
// last committed plan, and a learned route survives a moved time bucket.
process.env.TZ = 'UTC';

const assert = require('node:assert/strict');
const path = require('node:path');
const { createSandbox, makeEnvelope, makeTypedRow } = require('./mock_tasker');
const { runScript } = require('./runner');

const ROOT = path.resolve(__dirname, '..');
const DATA = 'Tasker/Tesla/Data/';
const nowSec = 1700000000;
const A = 'event_A_kx8f00';
const B = 'event_B_kx8f00';

function event(id, offset) {
  return { id: id, start: nowSec + offset, end: nowSec + offset + 1800, duration: 0, title: id, desc: '', loc: 'Work', coords: '52.0,-2.0' };
}
function row(id, offset, fields) {
  return makeTypedRow(Object.assign({
    rowType: 'EVENT', title: id, coords: '52.0,-2.0', mode: 'DRIVE', displayTime: nowSec + offset,
    departTime: nowSec + offset, apiTimeType: 'DEPART', apiTimeUnix: nowSec + offset, evId: id, evLoc: 'Work',
    engineLateMins: 0, currentLegStable: false, dropinStatusFlag: 'none', safeDesc: '', adHoc: [],
    routeDurationSecs: 600, routeDistanceMiles: 5, departurePolicy: 'JIT', planningDay: '2023-11-14', originSource: 'LIVE_BASE'
  }, fields || {}));
}
function compile(files, passId, rows) {
  const { sandbox, store } = createSandbox({
    locals: Object.assign({ block_queue: makeEnvelope(rows, { eof: rows.length === 0, skipIdxUntil: 1 }), virtual_time: String(nowSec) }, passId ? { tds_pass_id: passId } : {}),
    globals: { User_At_Base: 'true', User_Loc: '51.9,-2.1' },
    files: files, nowMs: nowSec * 1000
  });
  runScript(path.join(ROOT, 'Compiler.js'), sandbox, store);
  assert(!store.runError, JSON.stringify(store.runError));
  return store;
}
function legs(files) {
  const m = JSON.parse(files[DATA + 'TDS_Run_Manifest.json']);
  return JSON.parse(files[m.itineraryPath]).map(function (l) { return l.targetEventId; });
}
function start(master) {
  return { [DATA + 'TDS_Master.json']: JSON.stringify(master), [DATA + 'Itin_Master.json']: '[]', [DATA + 'TDS_Overrides.json']: '{}' };
}

(function replanReplaces() {
  let f = start([event(A, 7200), event(B, 14400)]);
  ['p1', 'p2', 'p3'].forEach(function (pass) {
    f = compile(f, pass, [row(A, 7200)]).files;
    f = compile(f, pass, [row(B, 14400)]).files;
    f = compile(f, pass, []).files;
    assert.deepEqual(legs(f), [A, B], pass + ' must hold each event once');
  });
  // B leaves the calendar: the next pass plans A only.
  f = compile(f, 'p4', [row(A, 7200)]).files;
  f = compile(f, 'p4', []).files;
  assert.deepEqual(legs(f), [A]);
  // An empty day retires the whole old plan.
  const done = compile(f, 'p5', []);
  assert.deepEqual(legs(done.files), []);
  assert(done.flashLog.some(function (l) { return l.indexOf('PREVIOUS_PASS_LEGS_RETIRED') !== -1; }));
})();

(function abortedChainIsDropped() {
  let f = start([event(A, 7200), event(B, 14400)]);
  f = compile(f, 'p1', [row(A, 7200, { dropinStatusFlag: 'attached_dropin' })]).files;
  assert.equal(JSON.parse(f[DATA + 'Pending_Compiler.json']).length, 1);
  f = compile(f, 'p2', [row(B, 14400)]).files;
  assert.deepEqual(legs(f), [B]);
})();

(function chainOfOnePassIsKept() {
  let f = start([event(A, 7200), event(B, 14400)]);
  f = compile(f, 'p1', [row(A, 7200, { dropinStatusFlag: 'attached_dropin' })]).files;
  f = compile(f, 'p1', [row(B, 14400)]).files;
  assert.deepEqual(legs(f), [A, B]);
})();

(function repeatedPublishFailuresKeepThePlan() {
  let f = compile(start([event(A, 7200)]), 'p1', [row(A, 7200)]).files;
  const good = JSON.parse(f[DATA + 'TDS_Run_Manifest.json']).activeGeneration;
  // Invalid candidates first, then torn writes.
  for (let i = 0; i < 3; i++) {
    const { sandbox, store } = createSandbox({ locals: { par1: '{"events":1}' }, globals: {}, files: f, nowMs: (nowSec + i) * 1000, serialMode: true });
    runScript(path.join(ROOT, 'Generation_Publisher.js'), sandbox, store);
    f = store.files;
  }
  for (let i = 0; i < 2; i++) {
    const run = createSandbox({ locals: { par1: JSON.stringify({ events: [], master: [], itinerary: [] }) }, globals: {}, files: f, nowMs: (nowSec + 10 + i) * 1000, serialMode: true });
    const w = run.sandbox.writeFile;
    run.sandbox.writeFile = function (p, c, a) { return w(p, /TDS_Events\./.test(p) ? 'torn' : c, a); };
    runScript(path.join(ROOT, 'Generation_Publisher.js'), run.sandbox, run.store);
    f = run.store.files;
    const m = JSON.parse(f[DATA + 'TDS_Run_Manifest.json']);
    assert.equal(m.state, 'failed');
    assert.equal(m.previousGeneration, good, 'failure ' + (i + 1) + ' must keep the committed plan');
  }
})();

(function learnedRouteKeepsAValidKey() {
  const target = 1700000000; // Tuesday 22:13 UTC, minute 1333
  const sample = { originCell: '1,1', destinationCell: '2,2', mode: 'DRIVE', dayClass: null, bucket: null, meanDurationSecs: 1000, sampleCount: 1, m2: 0, distanceMiles: 5, createdAt: target, updatedAt: target, expiresAt: target + 80000, targetUnix: target, apiUnix: target };
  const old = Object.assign({}, sample, { dayClass: 0, bucket: 1320, expiresAt: target + 900000 });
  const files = {
    [DATA + 'TDS_Route_Cache.json']: JSON.stringify({ schemaVersion: 1, updatedAt: target, entries: { '1,1~~2,2~~DRIVE~~1320~~0': old } }),
    [DATA + 'Temp_Route_Cache.json']: JSON.stringify({ schemaVersion: 1, updatedAt: target, entries: { ['1,1~~2,2~~DRIVE~~' + target]: sample } })
  };
  const { sandbox, store } = createSandbox({ files: files, nowMs: (target + 60) * 1000 });
  assert.match(sandbox.cacheManager('ROLLUP_DUE_TEMP', { nowSec: target + 60 }), /^OK/);
  const entries = JSON.parse(store.files[DATA + 'TDS_Route_Cache.json']).entries;
  assert.deepEqual(Object.keys(entries), ['1,1~~2,2~~DRIVE~~1333~~0']);
  assert.equal(entries['1,1~~2,2~~DRIVE~~1333~~0'].sampleCount, 2);
})();

console.log('PASS: planning pass — replans replace, failures keep the plan, learned routes stay readable');
