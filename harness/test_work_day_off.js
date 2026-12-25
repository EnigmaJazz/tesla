// Work on a bank holiday (England and Wales) or during leave is not planned.
process.env.TZ = 'Europe/London';
const assert = require('node:assert/strict');
const path = require('node:path');
const { createSandbox } = require('./mock_tasker');
const { runScript } = require('./runner');

// Plan the events from 12 hours before the given day.
function planned(y, m, d, events) {
  const at = (h) => new Date(y, m - 1, d, h).getTime();
  const locals = {};
  events.forEach((e, k) => {
    const i = k + 1;
    locals['ce_title' + i] = e.title; locals['ce_event_id' + i] = 'e' + i; locals['ce_description' + i] = e.desc || '';
    locals['ce_start_time' + i] = String(at(e.allDay ? 0 : 9)); locals['ce_end_time' + i] = String(at(e.allDay ? 24 : (e.end || 17)));
    locals['ce_location' + i] = e.loc || ''; locals['ce_calendar' + i] = e.cal || 'Personal'; locals['ce_all_day' + i] = e.allDay ? 'true' : 'false';
  });
  const nowMs = at(-12);
  const { sandbox, store } = createSandbox({ files: {}, nowMs, locals, serialMode: true, globals: { TIMEMS: String(nowMs) } });
  const p = path.resolve(__dirname, '..', 'Alpha.js');
  sandbox.__currentScriptPath = p;
  runScript(p, sandbox, store);
  assert(!store.runError, JSON.stringify(store.runError));
  return JSON.parse(store.locals.tds_temp_json).length > 0;
}
const shift = (o) => Object.assign({ title: 'Shift', loc: 'office', cal: 'Work' }, o);

const tests = {
  'bank holidays skip work': () => {
    // Published dates for England and Wales.
    [[2026, 4, 3], [2026, 4, 6], [2026, 5, 4], [2026, 5, 25], [2026, 8, 31], [2026, 12, 25], [2026, 12, 28],
      [2027, 1, 1], [2027, 3, 26], [2027, 3, 29], [2027, 5, 3], [2027, 5, 31], [2027, 8, 30], [2027, 12, 27], [2027, 12, 28],
      [2028, 1, 3], [2028, 4, 14], [2028, 4, 17], [2022, 12, 26], [2022, 12, 27], [2023, 1, 2]].forEach((d) => assert.equal(planned(...d, [shift()]), false, d.join('-')));
  },
  'other days keep work': () => {
    [[2026, 12, 29], [2027, 1, 4], [2027, 5, 10], [2027, 8, 23], [2027, 3, 30], [2026, 12, 24]].forEach((d) => assert.equal(planned(...d, [shift()]), true, d.join('-')));
  },
  'an event named Work in another calendar is work': () => assert.equal(planned(2026, 12, 28, [shift({ title: 'Work', cal: 'Personal' })]), false),
  'a personal event stays on a bank holiday': () => assert.equal(planned(2026, 12, 28, [shift({ title: 'Workout', cal: 'Personal', end: 10 })]), true),
  '#essential keeps a shift on a bank holiday': () => assert.equal(planned(2026, 12, 28, [shift({ desc: '#essential' })]), true),
  'leave skips a full work day': () => assert.equal(planned(2026, 12, 29, [shift(), { title: 'Annual leave', allDay: true }]), false),
  'a holiday in Scotland keeps work': () => assert.equal(planned(2027, 11, 30, [shift(), { title: "St Andrew's Day (Scotland)", desc: 'Public holiday', cal: 'Holidays in United Kingdom', allDay: true }]), true)
};
let failed = 0;
Object.keys(tests).forEach((n) => { try { tests[n](); console.log('PASS: ' + n); } catch (e) { failed++; console.log('FAIL: ' + n + ' - ' + e.message); } });
process.exit(failed ? 1 : 0);
