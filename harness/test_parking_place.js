// #park:<place> in an event or a stay: the drive goes to the parking place, and a
// second leg goes from there to the event. Specs: odd/tasks/parking-place.md.
process.env.TZ = 'Europe/London';
const assert = require('node:assert/strict');
const path = require('node:path');
const { createSandbox } = require('./mock_tasker');
const { runScript } = require('./runner');

const DATA = 'Tasker/Tesla/Data/';
const GEN = 'gen:1798441200:ab12';
const at = (h, m) => Date.UTC(2026, 11, 29, h, m || 0) / 1000; // a Tuesday
const HOME = '51.9,-2.1';

function run(name, now, files, locals, globals) {
  const { sandbox, store } = createSandbox({ files, nowMs: now * 1000, serialMode: true, locals,
    globals: Object.assign({ TDS_Active_Generation: GEN, Home_Coords: HOME, Departure_Buffer_Mins: '5', Arrival_Buffer_Mins: '5', Max_Walk_Meters: '8046' }, globals) });
  const p = path.resolve(__dirname, '..', name);
  sandbox.__currentScriptPath = p;
  runScript(p, sandbox, store);
  assert(!store.runError, JSON.stringify(store.runError));
  assert(!store.flashLog.some((l) => /_CRASH/.test(String(l))), store.flashLog.join('\n'));
  return store;
}

// Alpha, then Finaliser: the calendar event to the published event and base record.
function ingest(desc, cache, long) {
  const now = at(7);
  const files = { [DATA + 'Geocode_Cache.json']: JSON.stringify(cache) };
  const a = run('Alpha.js', now, files, { ce_title1: 'Visit', ce_event_id1: 'e1', ce_description1: desc, ce_location1: 'Office',
    ce_start_time1: String(at(9) * 1000), ce_end_time1: String(at(long ? 17 : 10) * 1000), ce_calendar1: 'Personal', ce_all_day1: 'false' }, { TIMEMS: String(now * 1000) });
  const f = run('Finaliser.js', now, a.files, { tds_temp_json: a.locals.tds_temp_json, raw_base_data: a.locals.raw_base_data });
  return { fetch: a.locals.locs_to_fetch, events: JSON.parse(f.locals.par1).events, base: f.files[DATA + 'TDS_Base_Geocodes.txt'] || '',
    log: f.flashLog.map(String).filter((l) => l.includes('PARKING_PLACE_UNRESOLVED')) };
}
const CACHE = { office: '51.94,-2.02', 'dy7 6hl': '51.947,-2.02' };

const tests = {
  'S1 the tag gives the event its parking place': () => {
    ['#park:DY7 6HL', 'Bring a pen\n#Park: DY7 6HL\nthen walk', '#park:DY7 6HL #arr:10', '<p>#park:DY7&nbsp;6HL</p>'].forEach((d) => {
      const r = ingest(d, CACHE);
      assert.equal(r.events[0].parkCoords, '51.947,-2.02', d);
      assert.equal(r.fetch, '');
    });
  },
  'S1 an unknown place is looked up, with the event place': () => assert.equal(ingest('#park:DY7 6HL', {}).fetch, 'Office^^DY7 6HL'),
  'S1 a stay keeps its parking place in the base record': () => {
    const r = ingest('#park:DY7 6HL', CACHE, true);
    assert.equal(r.base.split('~')[7], '51.947,-2.02');
    assert.deepEqual(r.events.map((e) => e.parkCoords), ['51.947,-2.02', '51.947,-2.02']);
  },
  'S2 a place with no coordinates is logged once, without its text': () => {
    const r = ingest('#park:DY7 6HL', { office: CACHE.office }, true);
    assert.equal(r.events[0].parkCoords, undefined);
    assert.equal(r.base.split('~')[7], '');
    assert.equal(r.log.length, 1);
    assert(!/dy7/i.test(r.log[0]));
  },
  'S11 without the tag the event and the base record do not change': () => {
    const r = ingest('no tag', CACHE, true);
    assert(!r.events.some((e) => 'park' in e || 'parkCoords' in e));
    assert.equal(r.base.split('~').length, 7);
  }
};
let failed = 0;
Object.keys(tests).forEach((n) => { try { tests[n](); console.log('PASS: ' + n); } catch (e) { failed++; console.log('FAIL: ' + n + ' - ' + e.message); } });
process.exit(failed ? 1 : 0);
