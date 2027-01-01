// TESLA_CONFIG.json (gitignored) overrides device setup; see TESLA_CONFIG.example.json.
// The anchor path Tasker/Tesla/ is the Tasker install root.
var TESLA_CFG = {};
try { TESLA_CFG = JSON.parse(readFile("Tasker/Tesla/TESLA_CONFIG.json") || "{}"); } catch (e) { TESLA_CFG = {}; }
var DATA_ROOT = (TESLA_CFG && typeof TESLA_CFG.dataRoot === "string" && TESLA_CFG.dataRoot) || "Tasker/Tesla/Data/";
// Normalize: a dataRoot without a trailing slash would silently concatenate into
// invalid paths (R4-WARNING on the extraction refactor).
if (DATA_ROOT.charAt(DATA_ROOT.length - 1) !== "/") { DATA_ROOT += "/"; }

// ==========================================
// V36 ENGINE SANDBOX (v16.5)
// - Drop-in Gravity: Evaluates Drop-ins against logical A-to-B trip windows on the fly.
// - ASAP Dispatch: Engine routes immediately and pads wait time at destination.
// - Ironclad Latch: Survives GPS drift while in meetings.
// [V16.5] Chronological simAtBase tracking & Temporal Ghost Trip Attachment.
// ==========================================

let GLOBAL_MASTER_ARR = [];

// Named windows/radii/speeds (AGENTS.md: no magic numbers).
const UNUSABLE_COORDS = "0,0";
const SNAP_RADIUS_M = 75;                 // snapCoords / base-latch proximity
const LATCH_RELEASE_RADIUS_M = 1000;      // geolatch release radius
const MEETING_RADIUS_M = 300;             // meeting / observation-marker proximity
const MEETING_LEAD_SECS = 7200;           // meeting eligibility pre-start window
const DRIVE_DISTANCE_M = 1500;            // walk→drive distance threshold
const TRANSIT_ZONE_RADIUS_M = 5000;       // city transit zone radius
const RECOVERY_WALK_RADIUS_M = 1500;      // recovery-mode walk threshold
const CAR_RECOVERY_RADIUS_M = 200;        // car-recovery / drive-mode radius
const BASE_DISTANCE_M = 300;              // away-from-base threshold
const NEXT_EVENT_DISTANCE_M = 500;        // far-next-event threshold
const DEPARTURE_WINDOW_SECS = 600;        // departure-window lower bound
const LATEST_DEPART_GRACE_SECS = 3600;    // latest-valid-depart grace
const GHOST_ATTACH_GRACE_SECS = 7200;     // ghost-attachment window
const GHOST_ATTACH_HORIZON_SECS = 43200;  // dropin attachment horizon (12h)
const ARRIVAL_SKIP_FORCED_RADIUS_M = 50;  // arrival-skip radius when forced
const ARRIVAL_SKIP_RADIUS_M = 200;        // arrival-skip radius
const MISSED_EVENT_MIN_SECS = 3600;       // shorter events (a pick-up) are still worth a late arrival
const ARRIVAL_SKIP_WINDOW_SECS = 10800;   // arrival-skip relevance window (3h)
const LONG_GAP_SECS = 10800;              // pitstop long-gap threshold (3h)
const PITSTOP_BUFFER_SECS = 1800;         // pitstop stay/detour buffer (30m)
const OVERNIGHT_STAY_SECS = 18000;        // overnight stay threshold (5h)
const NIGHT_END_HOUR = 5;                 // a stay that starts before 05:00 is still the night
const SIM_MIN_ADVANCE_SECS = 120;         // simulation floor (now + 2m)
const EARLY_EOD_EVAL_WINDOW_SECS = 14400; // early-EOD evalStart window (4h)
const CLOSE_UNSET_SENTINEL = 2000000000;  // no-close sentinel (year 2033)
const DIST_UNKNOWN_SENTINEL = 99999;      // no-base distance sentinel
const EOD_HORIZON_DAYS = 8;               // sevenDayHorizonSec horizon (8 days)
const EOD_HORIZON_INCLUSIVE_OFFSET_SECS = 1; // include the final second before the calendar-day boundary
const DURATION_ESTIMATE_SECS = 3600;       // EOD/event duration fallback estimate
const CACHE_RECENCY_WINDOW_SECS = 900;     // master-cache recency window (15m)
const TOD_WRAP_MINUTES = 720;              // tod-diff wrap point (12h)
const TOD_DAY_MINUTES = 1440;              // minutes per day
const TOD_BUCKET_TOLERANCE_MINUTES = 60;   // tod bucket tolerance
const BLOCK_BREAK_RADIUS_M = 50;           // mode-change block-break radius
const DEFAULT_MAX_WALK_METERS = 8046;      // Max_Walk_Meters default (5 mi)
const EOF_SKIP_OFFSET = 99;                // EOF skipIdxUntil offset
const LATENESS_DELTA_MINS = 5;             // lateness-reduction delta threshold
const DAY_GROUP_DUPE_LIMIT = 3;            // same-day group duplicates before fetch

const DURATION_MAX_SENTINEL = 99999999999;        // getBase shortest-duration init sentinel
// TDS_Base_Geocodes.txt always-active base: start "0" and end "5000000000"
// means the base is active at any time. Fields are strings, so the sentinels
// are strings (numeric constants would never match the === comparison).
const ALWAYS_ACTIVE_BASE_START = "0";             // always-active base start field
const ALWAYS_ACTIVE_BASE_END = "5000000000";      // always-active base end field
const DEFAULT_BUFFER_MINS = 5;                    // Arrival/Departure_Buffer_Mins fallback (minutes)
const DEFAULT_LIVE_TRAFFIC_THRESHOLD_SECS = 7200; // Live_Traffic_Threshold fallback (seconds)

// Typed-queue envelope schema version. Producer side of the wire contract whose
// consumer (Compiler.js) names the same value TYPED_QUEUE_SCHEMA_VERSION.
const TYPED_QUEUE_SCHEMA_VERSION = 1;
// Unit-conversion, raw-data and field-index constants (AGENTS.md: no magic numbers).
const SECONDS_PER_MIN = 60;            // minutes -> seconds
const MS_PER_SEC = 1000;               // milliseconds per second
const MINUTES_PER_HOUR = 60;           // minutes per hour (tod decomposition)
const MIN_RAW_DATA_LEN = 3;            // raw base/AdHoc data string length floor
const MIN_ADHOC_FIELDS = 3;            // AdHoc_Base ~-separated field floor
const BASE_FIELD_COORDS = 2;           // TDS_Base_Geocodes.txt field: lat,lon
const BASE_FIELD_NAME = 4;             // TDS_Base_Geocodes.txt field: display name
const BASE_FIELD_ID = 6;               // TDS_Base_Geocodes.txt field: base id
const BASE_FIELD_PARK = 7;             // TDS_Base_Geocodes.txt field: parking place, only with a #park: tag
const MEETING_LATCH_PREFIX = "MEET~";      // Active_Geo_Latch of an event
const PARKING_ID_PREFIX = "PRK_";      // the drive to a parking place, before the id of the leg it serves
const PARKING_DWELL_SECS = 60;          // the Compiler starts a leg this long after the arrival of the leg before it
const ADHOC_FIELD_COORDS = 2;          // AdHoc_Base field: lat,lon
const WEEKDAY_NAME_HORIZON_DAYS = 6;   // days past which a weekday is "Next <day>"
const TWO_DIGIT_PAD_WIDTH = 2;         // zero-pad width for date/time components
const DEFAULT_BLOCK_INDEX = 1;         // idx local fallback
const DEFAULT_GENERATION_ID = "gen:0:0000"; // generationId fallback
const DEFAULT_DAILY_WALK_METERS = 0;   // Daily_Walk_Meters fallback
const HOLD_UNTIL_UNSET_SECS = 0;       // TDS_Hold_Until fallback
const TOD_UNSET_SENTINEL = -999;       // route-cache tod unset sentinel
const MODE_TEXT_LINK_REGEX = /(?:https?:\/\/|www\.)\S+|\b[\w-]+(?:\.[\w-]+)+(?:\/\S*)?/gi; // links and host names
const UNREADABLE_PLAN_MENU = JSON.stringify({
    code: "ITINERARY_READ_UNKNOWN",
    config: { notify: true, notifyTitle: "Plan not readable", notifyText: "The itinerary files cannot be read. No trips were planned." },
    menu: { title: "⚠️ The itinerary files cannot be read", labels: ["Try again", "Stop"], s: ["TDS_Sync", "HALT_ENGINE"] }
}); // stepConflict is always a JSON menu for the prompt task

let ovrRaw = "";
try { ovrRaw = readFile(DATA_ROOT + "TDS_Overrides.json") || "{}"; } catch(e) {
    flash(JSON.stringify({ timestamp: Math.floor(Date.now() / 1000), generationId: global('TDS_Active_Generation') || null,
        component: "Sandbox", severity: "warn", code: "OVERRIDES_READ_FAILED", tripId: null, details: { reason: String(e && e.message || e) } }));
}
let OVR = {};
try { OVR = JSON.parse(ovrRaw); } catch(e) {
    flash(JSON.stringify({ timestamp: Math.floor(Date.now() / 1000), generationId: global('TDS_Active_Generation') || null,
        component: "Sandbox", severity: "warn", code: "OVERRIDES_PARSE_FAILED", tripId: null, details: { reason: String(e && e.message || e) } }));
}
function getOvr(key) { return OVR[key] || ""; }

// Phase 6 (REQ-6STATE-1): Completed_Stops is trip-state-only. The snapshot is
// read ONCE at module top (single-snapshot-per-pass) from
// state.completedStops; the legacy global is no longer read or written.
let completedStopsRaw = "";
const sbArrivals = {}; // exact trip id -> observed arrival time
try {
    const stRaw = readFile(DATA_ROOT + "TDS_Trip_State.json") || "";
    if (!stRaw) {
        flash(JSON.stringify({ timestamp: Math.floor(Date.now() / 1000), generationId: global('TDS_Active_Generation') || null,
            component: "Sandbox", severity: "warn", code: "TRIP_STATE_READ_FAILED", tripId: null, details: { path: DATA_ROOT + "TDS_Trip_State.json", reason: "empty" } }));
    } else if (stRaw.indexOf("%") === 0) {
        flash(JSON.stringify({ timestamp: Math.floor(Date.now() / 1000), generationId: global('TDS_Active_Generation') || null,
            component: "Sandbox", severity: "warn", code: "TRIP_STATE_READ_FAILED", tripId: null, details: { path: DATA_ROOT + "TDS_Trip_State.json", reason: "unexpanded" } }));
    }
    if (stRaw) {
        const parsedState = JSON.parse(stRaw);
        const stopMap = parsedState.completedStops || {};
        const stopKeys = [];
        for (let sk in stopMap) {
            if (stopMap.hasOwnProperty(sk)) stopKeys.push(sk);
        }
        completedStopsRaw = stopKeys.join(",");
        const arrivalTrips = parsedState.trips || {};
        for (let tk in arrivalTrips) {
            if (arrivalTrips.hasOwnProperty(tk) && arrivalTrips[tk] && typeof arrivalTrips[tk].observedArrivalUnix === "number") sbArrivals[tk] = arrivalTrips[tk].observedArrivalUnix;
        }
    }
} catch (e) {
    flash(JSON.stringify({ timestamp: Math.floor(Date.now() / 1000), generationId: global('TDS_Active_Generation') || null,
        component: "Sandbox", severity: "warn", code: "TRIP_STATE_READ_FAILED", tripId: null, details: { reason: String(e && e.message || e) } }));
}

// E1 (RULE-8C): preferences are read directly from the PREFS file —
// Route_Defaults lives in TDS_Routine_Preferences.json, not OVR.
let prefsRaw = "";
try { prefsRaw = readFile(DATA_ROOT + "TDS_Routine_Preferences.json") || "{}"; } catch(e) {
    flash(JSON.stringify({ timestamp: Math.floor(Date.now() / 1000), generationId: global('TDS_Active_Generation') || null,
        component: "Sandbox", severity: "warn", code: "PREFS_READ_FAILED", tripId: null, details: { reason: String(e && e.message || e) } }));
}
let PREFS = {};
try { PREFS = JSON.parse(prefsRaw); } catch(e) {
    flash(JSON.stringify({ timestamp: Math.floor(Date.now() / 1000), generationId: global('TDS_Active_Generation') || null,
        component: "Sandbox", severity: "warn", code: "PREFS_PARSE_FAILED", tripId: null, details: { reason: String(e && e.message || e) } }));
}
function getPrefs(key) { return PREFS[key] || ""; }

// OVR-10 (REQ-OVR10-1): exact-key readers over the schema-v2 stores. Identity
// membership MUST use own-property keys of eventOverrides/seriesPreferences —
// never substring matching — so decoy occurrence IDs like ev_10 can never
// satisfy an ev_1 lookup. CSV projections remain compatibility views; the
// exact-token fallback preserves legacy files without substring matches.
function getOvrEntry(occId) {
    const map = (OVR && OVR.eventOverrides) || {};
    if (typeof occId !== "string" || occId === "") return null;
    return Object.prototype.hasOwnProperty.call(map, occId) ? map[occId] : null;
}
function hasExactOverride(occId, field, value) {
    const entry = getOvrEntry(occId);
    if (!entry) return false;
    if (field === "mode") return entry.mode === value;
    if (field === "pitstop") return entry.pitstop === value;
    if (field === "skip") return entry.skip === true;
    if (field === "ignoreLateness") return entry.ignoreLateness === true;
    if (field === "ignoreWalk") return entry.ignoreWalk === true;
    if (field === "ignoreParadox") return entry.ignoreParadox === true;
    return false;
}
// Exact-row membership over CSV rows and in-memory accumulators. A row matches
// only when it equals the occurrence id or starts with "<id>~" (suffixed rows
// like ev_1~fixed) — never a bare substring.
function csvHasOccurrence(csv, occId) {
    if (!csv || typeof occId !== "string" || occId === "") return false;
    const rows = csv.split(",");
    for (let r = 0; r < rows.length; r++) {
        const row = rows[r];
        if (row === occId) return true;
        if (row.indexOf(occId + "~") === 0) return true;
    }
    return false;
}
// Lateness mode: a map-backed ignoreLateness entry carries latenessMode; an
// entry without it is "shifted". Rows (eventId~fixed / ~shifted) are matched by
// exact row, so a decoy id can never satisfy it.
function getLatenessMode(evId, ignoredLatenessStr) {
    const entry = getOvrEntry(evId);
    if (entry && entry.ignoreLateness === true) return (entry.latenessMode === "fixed") ? "fixed" : "shifted";
    if (ignoredLatenessStr) {
        const rows = ignoredLatenessStr.split(",");
        for (let r = 0; r < rows.length; r++) {
            const p = rows[r].split("~");
            if (p[0] === evId && p.length > 1) return p[1].trim().toLowerCase();
        }
    }
    return "shifted";
}
function hasExactPref(seriesId, routeSig, modifier) {
    const map = (PREFS && PREFS.seriesPreferences) || {};
    if (typeof seriesId !== "string" || typeof routeSig !== "string" || typeof modifier !== "string") return false;
    if (!Object.prototype.hasOwnProperty.call(map, seriesId)) return false;
    const routes = map[seriesId] || {};
    if (!Object.prototype.hasOwnProperty.call(routes, routeSig)) return false;
    const defaults = (routes[routeSig] || {}).defaults || {};
    return Object.prototype.hasOwnProperty.call(defaults, modifier) && defaults[modifier] === true;
}

// True when the series has the default "shifted" for a route to this place, and no
// route to it has the default "fixed".
function hasShiftedDefaultTo(evId, destCoords) {
    const parsed = parseOccurrenceId(evId, "Sandbox");
    const map = (PREFS && PREFS.seriesPreferences) || {};
    if (!parsed.ok || !Object.prototype.hasOwnProperty.call(map, parsed.coreId)) return false;
    const routes = map[parsed.coreId] || {};
    const hasDefault = function (modifier) {
        return Object.keys(routes).some(function (sig) { return sig.split("^")[1] === destCoords && hasExactPref(parsed.coreId, sig, modifier); });
    };
    return hasDefault("IGNORELATENESS~shifted") && !hasDefault("IGNORELATENESS~fixed");
}

let trimmedEventsRaw = getOvr('Trimmed_Events');
let skippedEvents = getOvr('Skipped_Events'); 

function getSafeId(eventObj) {
    if (!eventObj) return "DEFAULT";
    return eventObj.id || "DEFAULT"; 
}

// [ID-2] Strict occurrence-ID parsing (inlined copy; canonical: ID_Parser.js).
// Occurrence IDs are <coreId>_<base36StartUnix>; cores may contain underscores,
// so the split uses lastIndexOf("_"). Malformed/out-of-range IDs flash
// ID_PARSE_REJECTED and skip the rejected work (no apply).
const ID_SUFFIX_MIN_UNIX = 1e9;
const ID_SUFFIX_MAX_UNIX = 2.5e9;
const ID_OCCURRENCE_REGEX = /^([0-9A-Za-z_]+)_([0-9A-Za-z]+)$/;
// Alpha mints <occurrenceId>_IN / _OUT for the arrival and departure of a base
// event. The marker is structural, so it is removed before the suffix decode;
// callers keep the full rawId as the key.
const ID_BASE_EVENT_MARKER_REGEX = /_(?:IN|OUT)$/;

// Route metric conversion: metres to statute miles (INV-0.7 columns 17/18).
const METERS_TO_MILES = 0.000621371;
// Actionability relevance window: an event more than 18 hours out is not a
// candidate for lateness/next-day decisions (named deadline, never a raw delta).
const RELEVANCE_WINDOW_SECS = 64800;
// Bounds for the raw target delta used by the lateness floor (6 hours).
const RAW_DELTA_BOUND_MINS = 360;

function parseOccurrenceId(rawId, component) {
    component = component || "ID_Parser";
    if (typeof rawId !== "string" || rawId.length === 0) {
        return rejectOccurrenceId(rawId, "empty_id", component);
    }
    const occurrenceId = rawId.replace(ID_BASE_EVENT_MARKER_REGEX, "");
    const lastSep = occurrenceId.lastIndexOf("_");
    if (lastSep <= 0 || lastSep === occurrenceId.length - 1) {
        return rejectOccurrenceId(rawId, "malformed_format", component);
    }
    const match = ID_OCCURRENCE_REGEX.exec(occurrenceId);
    if (!match) {
        return rejectOccurrenceId(rawId, "malformed_format", component);
    }
    const suffixNum = parseInt(match[2], 36);
    if (isNaN(suffixNum) || suffixNum < ID_SUFFIX_MIN_UNIX || suffixNum >= ID_SUFFIX_MAX_UNIX) {
        return rejectOccurrenceId(rawId, "invalid_suffix", component);
    }
    return { ok: true, coreId: match[1], instanceStartUnix: suffixNum, rawId: rawId };
}

function rejectOccurrenceId(rawId, reason, component) {
    flash(JSON.stringify({
        timestamp: Math.floor(Date.now() / 1000),
        generationId: null,
        component: component,
        severity: "WARN",
        code: "ID_PARSE_REJECTED",
        tripId: null,
        details: { rawId: rawId, reason: reason }
    }));
    return { ok: false, reason: reason };
}

// Phase 2 reader cutover: discover the committed generation through the manifest.
// Mirrors TDS_Helper.readActive; includes a legacy fallback while the migration
// is in flight.
function readJson(path) {
    let raw = "";
    try { raw = readFile(path) || ""; } catch(e) {
        flash(JSON.stringify({ timestamp: Math.floor(Date.now() / 1000), generationId: global('TDS_Active_Generation') || null,
            component: "Sandbox", severity: "error", code: "FILE_READ_FAILED", tripId: null, details: { path: path, reason: String(e && e.message || e) } }));
    }
    if (!raw || raw.indexOf("%") === 0) return null;
    try { return JSON.parse(raw); } catch(e) {
        flash(JSON.stringify({ timestamp: Math.floor(Date.now() / 1000), generationId: global('TDS_Active_Generation') || null,
            component: "Sandbox", severity: "error", code: "FILE_PARSE_FAILED", tripId: null, details: { path: path, reason: String(e && e.message || e) } }));
        return null;
    }
}
// R1: three-state read. readJson collapses "missing" and "unreadable" into
// null; this reader keeps them distinct so a read/parse failure is never
// mistaken for a genuinely empty source. readJson is unchanged for its other
// callers.
function readJsonState(path) {
    let raw = "";
    try { raw = readFile(path); } catch (e) {
        flash(JSON.stringify({ timestamp: Math.floor(Date.now() / 1000), generationId: global('TDS_Active_Generation') || null,
            component: "Sandbox", severity: "error", code: "FILE_READ_FAILED", tripId: null, details: { path: path, reason: String(e && e.message || e) } }));
        return { state: "unreadable" };
    }
    if (!raw) return { state: "missing" };
    if (raw.indexOf("%") === 0) return { state: "unreadable" };
    try { return { state: "ok", value: JSON.parse(raw) }; } catch (e) {
        flash(JSON.stringify({ timestamp: Math.floor(Date.now() / 1000), generationId: global('TDS_Active_Generation') || null,
            component: "Sandbox", severity: "error", code: "FILE_PARSE_FAILED", tripId: null, details: { path: path, reason: String(e && e.message || e) } }));
        return { state: "unreadable" };
    }
}
function pathFor(g, kind) {
    return DATA_ROOT + (kind === "events" ? "TDS_Events." : kind === "master" ? "TDS_Master." : "Itin_Master.") + String(g).replace(/:/g, "_") + ".json";
}

// Phase 3 PR-E: Local copy of readActiveGeneration. The canonical
// implementation lives in TDS_Helper.js. Kept local because Tasker
// scripts are standalone and cannot call functions from other scripts.
// R2: uses readJsonState so a read/parse failure is UNKNOWN, never an empty day.
function readActiveGeneration(kind) {
    const manifestRead = readJsonState(DATA_ROOT + "TDS_Run_Manifest.json");
    const m = manifestRead.state === "ok" ? manifestRead.value : null;
    const key = kind === "events" ? "eventsPath" : kind === "master" ? "masterPath" : "itineraryPath";
    if (m && m.state === "committed" && m.activeGeneration) {
        const activeRead = readJsonState(m[key] || pathFor(m.activeGeneration, kind));
        if (activeRead.state === "ok" && activeRead.value !== null) return activeRead.value;
    }
    if (m && m.previousGeneration) {
        const prevRead = readJsonState(pathFor(m.previousGeneration, kind));
        if (prevRead.state === "ok" && prevRead.value !== null) return prevRead.value;
    }
    const legacyRead = readJsonState(DATA_ROOT + (kind === "events" || kind === "master" ? "TDS_Master.json" : "Itin_Master.json"));
    if (legacyRead.state === "ok" && legacyRead.value !== null) return legacyRead.value;
    // R2: a source that exists but yields no usable data is UNKNOWN (transient
    // read failure / corrupt file / a manifest that promises a generation).
    // Only the true first-publish case — manifest missing AND legacy missing —
    // is a legitimately empty day.
    if (manifestRead.state === "ok" || manifestRead.state === "unreadable" || legacyRead.state === "unreadable") return null;
    if (manifestRead.state === "missing" && legacyRead.state === "missing") return [];
    return null;
}

// P1-2: an UNKNOWN itinerary read degrades to "nothing carried" (never a
// crash); the ITINERARY_READ_UNKNOWN flash is the degradation signal.
function readActiveItinerarySafe() {
    let itin = readActiveGeneration("itinerary");
    if (itin === null) {
        flash(JSON.stringify({
            timestamp: Math.floor(Date.now() / 1000),
            generationId: global('TDS_Active_Generation') || null,
            component: "Sandbox",
            severity: "error",
            code: "ITINERARY_READ_UNKNOWN",
            tripId: null,
            details: { kind: "itinerary" }
        }));
        return [];
    }
    return itin;
}

function getTrimmedEnd(evId, rawEnd, start, trimRaw) {
    let e = rawEnd || (start + DURATION_ESTIMATE_SECS);
    if (trimRaw && csvHasOccurrence(trimRaw, evId)) {
        let tRows = trimRaw.split(",");
        for (let t = 0; t < tRows.length; t++) {
            let tp = tRows[t].split("~");
            if (tp[0] === evId && !isNaN(parseInt(tp[1], 10))) e = Math.min(e, parseInt(tp[1], 10));
        }
    }
    return e;
}

function isIdInChain(testId, chainStr) {
    if (!chainStr || chainStr.indexOf("~") === -1) return false;
    // The handler projects chains as CSV rows; "|" is the legacy separator.
    let parts = chainStr.split(/[|,]/);
    for (let c = 0; c < parts.length; c++) {
        let cParts = parts[c].split("~");
        if (cParts.length !== 2) continue;
        let sIdx = -1, eIdx = -1, tIdx = -1;
        for (let x = 0; x < GLOBAL_MASTER_ARR.length; x++) {
            let mId = getSafeId(GLOBAL_MASTER_ARR[x]);
            if (mId === cParts[0]) sIdx = x;
            if (mId === cParts[1]) eIdx = x;
            if (mId === testId)   tIdx = x;
        }
        if (sIdx !== -1 && eIdx !== -1 && tIdx !== -1 && tIdx >= sIdx && tIdx <= eIdx) return true;
    }
    return false;
}

function getDist(lat1, lon1, lat2, lon2) {
    let R = 6371e3; let rLat1 = lat1 * Math.PI / 180; let rLat2 = lat2 * Math.PI / 180;
    let dLat = (lat2 - lat1) * Math.PI / 180; let dLon = (lon2 - lon1) * Math.PI / 180;
    let a = Math.sin(dLat / 2) * Math.sin(dLat / 2) + Math.cos(rLat1) * Math.cos(rLat2) * Math.sin(dLon / 2) * Math.sin(dLon / 2);
    return R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

function forceSeconds(val) {
    let v = parseFloat(val); if (isNaN(v) || v <= 0) return 0;
    return Math.floor(v); 
}

function getSpeed(mode) {
    let map = { "WALK": 1.4, "TRANSIT": 8.0, "LIFT": 10.0, "DRIVE": 13.0 };
    return map[mode] || 1.4;
}

const SECONDS_PER_DAY = 86400;

// INV-0.2: DST-safe LOCAL day-boundary comparison. The device timezone IS the
// configured timezone (no TZ config exists; Gatekeeper already derives its tod
// buckets from local getHours()). JS Date local getters resolve the local day
// exactly — a 23/24/25-hour day still has one unambiguous local midnight — so
// (y, m, d) equality is DST-safe by construction (unlike fixed-second math).
function localDayBoundaryUnix(unixSec) {
    const d = new Date(unixSec * 1000);
    return new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime() / 1000;
}

// A stay that ends before the user can arrive. It is not a base in this pass.
let sbMissedStayId = "";

function getBase(targetTimeSecs) {
    let baseCoords = global('Home_Coords') || "0,0"; 
    let baseName = "Home"; 
    let baseData = readFile(DATA_ROOT + "TDS_Base_Geocodes.txt") || "none";
    
    if (baseData !== "none" && baseData.length > MIN_RAW_DATA_LEN) {
        let bases = baseData.split("|");
        let bestBase = null;
        let shortestDuration = DURATION_MAX_SENTINEL; 

        for (let j = 0; j < bases.length; j++) {
            if (!bases[j]) continue; 
            let parts = bases[j].split("~");
            let bStart = parseFloat(parts[0]);
            let bEnd = parseFloat(parts[1]);
            
            let bId = parts[BASE_FIELD_ID];
            if (bId && bId === sbMissedStayId) continue;
            if (bId) {
                bEnd = getTrimmedEnd(bId, bEnd, bStart, trimmedEventsRaw);
                bEnd = getTrimmedEnd(bId + "_OUT", bEnd, bStart, trimmedEventsRaw);
            }
            let bDur = bEnd - bStart;

            if (targetTimeSecs >= bStart && targetTimeSecs <= bEnd) {
                if (bDur < shortestDuration) {
                    shortestDuration = bDur;
                    bestBase = { coords: parts[BASE_FIELD_COORDS], name: parts[BASE_FIELD_NAME] || "Base", end: bEnd, park: usablePark(parts[BASE_FIELD_PARK], parts[BASE_FIELD_COORDS]) };
                }
            }
        }
        if (bestBase) return bestBase;
    }
    return { coords: baseCoords, name: baseName };
}

function distBetween(a, b) {
    const p = a.split(","), q = b.split(",");
    return getDist(parseFloat(p[0]), parseFloat(p[1]), parseFloat(q[0]), parseFloat(q[1]));
}

// The parking place of an event or a stay, or "" without one. A place at the
// event itself needs no second leg.
function usablePark(parkCoords, placeCoords) {
    const park = String(parkCoords || "").trim();
    if (!/^-?[\d.]+,-?[\d.]+$/.test(park) || park === UNUSABLE_COORDS) return "";
    return distBetween(park, placeCoords || UNUSABLE_COORDS) > SNAP_RADIUS_M ? park : "";
}

// A target is a place with coords and an optional park.
function parkedOnwardMode(target) {
    return getRecoveryMode(target.park, target.coords, distBetween(target.park, target.coords));
}

// With the car already at the parking place there is nothing to drive.
function modeWithParkedCar(mode, from, target, carLoc) {
    if (mode !== "DRIVE" || !target.park || distBetween(carLoc, target.park) > CAR_RECOVERY_RADIUS_M) return mode;
    return getRecoveryMode(from, target.coords, distBetween(from, target.coords));
}

// A car at the parking place of the base is at the base.
function isCarAtBase(carLoc, base) {
    return distBetween(carLoc, base.coords) <= BASE_DISTANCE_M || (!!base.park && distBetween(carLoc, base.park) <= BASE_DISTANCE_M);
}
function isCarAwayFrom(carLoc, base) {
    return distBetween(carLoc, base.coords) > BASE_DISTANCE_M && !isCarAtBase(carLoc, base);
}

// The latch of an event stays until the user is at a base or in the car. When the
// plan no longer has that event, it ended while the user was there.
function isEndedEventLatch(latch) {
    return latch.indexOf(MEETING_LATCH_PREFIX) === 0
        && !GLOBAL_MASTER_ARR.some(function (e) { return getSafeId(e) === latch.slice(MEETING_LATCH_PREFIX.length); });
}

// The base that applies when a temporary base at loc ends, or null when loc is
// not at that base or the next base is the same place.
function baseAfterTemporary(base, loc) {
    if (!(base.end > 0) || distBetween(loc, base.coords) > BASE_DISTANCE_M) return null;
    const next = getBase(base.end + 1);
    return (next.coords !== UNUSABLE_COORDS && distBetween(loc, next.coords) > BASE_DISTANCE_M) ? next : null;
}

function getDayPrefix(targetUnixSecs, currentUnixSecs) {
    let tDate = new Date(targetUnixSecs * 1000);
    let cDate = new Date(currentUnixSecs * 1000);
    let tMidnight = new Date(tDate.getFullYear(), tDate.getMonth(), tDate.getDate()).getTime();
    let cMidnight = new Date(cDate.getFullYear(), cDate.getMonth(), cDate.getDate()).getTime();
    let diffDays = Math.round((tMidnight - cMidnight) / (SECONDS_PER_DAY * MS_PER_SEC));
    
    if (diffDays === 0) return "Today";
    if (diffDays === 1) return "Tomorrow";
    let days = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
    return (diffDays > WEEKDAY_NAME_HORIZON_DAYS) ? ("Next " + days[tDate.getDay()]) : days[tDate.getDay()];
}

function localPlanningDay(targetUnixSecs) {
    let d = new Date(targetUnixSecs * 1000);
    let y = d.getFullYear();
    let m = ("0" + (d.getMonth() + 1)).slice(-TWO_DIGIT_PAD_WIDTH);
    let day = ("0" + d.getDate()).slice(-TWO_DIGIT_PAD_WIDTH);
    return y + "-" + m + "-" + day;
}

// Every event and stay with a parking place, as { coords, park }.
function placesWithPark(events) {
    const places = events.map(function (e) { return { coords: e.coords || UNUSABLE_COORDS, park: usablePark(e.parkCoords, e.coords) }; });
    const baseRaw = readFile(DATA_ROOT + "TDS_Base_Geocodes.txt") || "";
    if (baseRaw.indexOf("%") === -1) baseRaw.split("|").forEach(function (row) {
        const f = row.split("~");
        places.push({ coords: f[BASE_FIELD_COORDS], park: usablePark(f[BASE_FIELD_PARK], f[BASE_FIELD_COORDS]) });
    });
    return places.filter(function (p) { return p.park !== ""; });
}

function snapCoords(rawCoords, masterArray, targetCoordsToIgnore) {
    if (!rawCoords || rawCoords === UNUSABLE_COORDS) return { coords: rawCoords, snapped: false };
    let parts = rawCoords.split(",");
    let rLat = parseFloat(parts[0]); let rLon = parseFloat(parts[1]);
    if (isNaN(rLat) || isNaN(rLon)) return { coords: rawCoords, snapped: false };

    if (targetCoordsToIgnore && targetCoordsToIgnore !== UNUSABLE_COORDS) {
        let tParts = targetCoordsToIgnore.split(",");
        if (getDist(rLat, rLon, parseFloat(tParts[0]), parseFloat(tParts[1])) <= SNAP_RADIUS_M) {
            return { coords: rawCoords, snapped: true };
        }
    }

    let homeRaw = global('Home_Coords') || "0,0";
    let hParts = homeRaw.split(",");
    let hLat = parseFloat(hParts[0]); let hLon = parseFloat(hParts[1]);
    if (!isNaN(hLat) && !isNaN(hLon) && hLat !== 0) {
        if (getDist(rLat, rLon, hLat, hLon) <= SNAP_RADIUS_M) return { coords: homeRaw.trim(), snapped: true };
    }

    let baseGeos = readFile(DATA_ROOT + "TDS_Base_Geocodes.txt") || "";
    if (baseGeos.indexOf("%") === -1 && baseGeos.length > 5) {
        let bRows = baseGeos.split("|");
        for (let b = 0; b < bRows.length; b++) {
            if (!bRows[b]) continue;
            let bParts = bRows[b].split("~");
            let bcP = (bParts[2] || "0,0").split(",");
            if (getDist(rLat, rLon, parseFloat(bcP[0]), parseFloat(bcP[1])) <= SNAP_RADIUS_M) return { coords: bParts[2].trim(), snapped: true };
        }
    }

    for (let e = 0; e < masterArray.length; e++) {
        let ecP = (masterArray[e].coords || "0,0").split(",");
        if (getDist(rLat, rLon, parseFloat(ecP[0]), parseFloat(ecP[1])) <= SNAP_RADIUS_M) return { coords: masterArray[e].coords.trim(), snapped: true };
    }

    const nearPark = placesWithPark(masterArray).find(function (p) { return distBetween(rawCoords, p.park) <= SNAP_RADIUS_M; });
    if (nearPark) return { coords: nearPark.park, snapped: true };
    return { coords: rawCoords, snapped: false };
}

function calcMode(startCoords, targetCoords, evStartStr, evText, evId) {
    let dist = getDist(parseFloat(startCoords.split(",")[0]), parseFloat(startCoords.split(",")[1]), parseFloat(targetCoords.split(",")[0]), parseFloat(targetCoords.split(",")[1]));
    let mode = "WALK";
    if (dist >= DRIVE_DISTANCE_M) mode = "DRIVE";

    let cityZonesRaw = global('City_Transit_Zones') || "";
    if (cityZonesRaw.length > 5 && dist >= DRIVE_DISTANCE_M) {
        let zones = cityZonesRaw.split("|");
        let evLat = parseFloat(targetCoords.split(",")[0]); let evLon = parseFloat(targetCoords.split(",")[1]);
        for (let z = 0; z < zones.length; z++) {
            let zLat = parseFloat(zones[z].split(",")[0]); let zLon = parseFloat(zones[z].split(",")[1]);
            if (getDist(evLat, evLon, zLat, zLon) <= TRANSIT_ZONE_RADIUS_M) { mode = "TRANSIT"; break; }
        }
    }
    
    let safeId = (evId || evStartStr || "").trim(); 
    let forced = false; 

    // Whole words only, and never inside a link: "Weightlifting" or a
    // drive.google.com URL must not force a mode.
    let modeText = String(evText || "").replace(MODE_TEXT_LINK_REGEX, " ");
    if (/\blift\b/i.test(modeText)) { mode = "LIFT"; forced = true; }
    else if (/\btransit\b/i.test(modeText)) { mode = "TRANSIT"; forced = true; }
    else if (/\bdrive\b/i.test(modeText)) { mode = "DRIVE"; forced = true; }

    if (safeId !== "") {
        if (hasExactOverride(safeId, "mode", "lift") || csvHasOccurrence(getOvr('Forced_Lifts'), safeId)) { mode = "LIFT"; forced = true; }
        if (hasExactOverride(safeId, "mode", "transit") || csvHasOccurrence(getOvr('Forced_Transit'), safeId)) { mode = "TRANSIT"; forced = true; }
        if (hasExactOverride(safeId, "mode", "walk") || csvHasOccurrence(getOvr('Forced_Walks'), safeId)) { mode = "WALK"; forced = true; }
        if (hasExactOverride(safeId, "mode", "drive") || csvHasOccurrence(getOvr('Forced_Drives'), safeId)) { mode = "DRIVE"; forced = true; }
        if (isIdInChain(safeId, getOvr('Forced_Drive_Chains'))) { mode = "DRIVE"; forced = true; }
        if (isIdInChain(safeId, getOvr('Forced_Lift_Chains')))  { mode = "LIFT"; forced = true; }
    }
    return { mode: mode, dist: dist, isForced: forced };
}

function getRecoveryMode(bLoc, cLoc, d) {
    if (d < RECOVERY_WALK_RADIUS_M) return "WALK";
    let m = calcMode(bLoc, cLoc, "0", "", "").mode;
    return (m === "TRANSIT") ? "TRANSIT" : "LIFT";
}

function getRemainingStops(evId, desc, completedRaw) {
    let stopRegex = /#stop:(\d+)/gi;
    let match; let planned = [];
    while ((match = stopRegex.exec(desc)) !== null) {
        planned.push(parseInt(match[1], 10));
    }
    if (planned.length === 0) return { secs: 0, arr: [] };

    let completed = [];
    if (completedRaw) {
        let csArr = completedRaw.split(",");
        for (let c=0; c<csArr.length; c++) {
            if (!csArr[c]) continue;
            if (csArr[c].indexOf(evId + "_") === 0) {
                let parts = csArr[c].split("_");
                completed.push(parseInt(parts[parts.length-1], 10)); 
            }
        }
    }

    let remSecs = 0; let pendingArr = [];
    for (let s=0; s<planned.length; s++) {
        let dur = planned[s];
        let cIdx = completed.indexOf(dur);
        if (cIdx !== -1) {
            completed.splice(cIdx, 1);
        } else {
            remSecs += (dur * SECONDS_PER_MIN);
            pendingArr.push(dur);
        }
    }
    return { secs: remSecs, arr: pendingArr };
}

// FU1 (REQ-6FU-1): per-pass accumulation of every observation staged in one
// Sandbox pass. The serial Tasker model delivers only the LAST staged par1/par2
// to TDS_State_Command, so observations are appended to an ordered array here
// and, at pass end, staged as ONE REDUCER_BATCH envelope — the reducer applies
// each sub-command in order. The synchronous reducer shim (harness) still
// applies each observation immediately (28/28 regression stays green); when the
// reducer is NOT a function (serial Tasker / harness serialMode) the batch is
// accumulated only, never double-applied. The reducer stays the sole writer of
// the state file and project() the sole writer of the five status globals
// (REQ-6STATE-2/3).
let stagedReducerCommands = [];
function stageReducerCommand(name, payload) {
    stagedReducerCommands.push({ command: name, payload: payload });
    if (typeof reducer === 'function') {
        setLocal('par1', name);
        setLocal('par2', JSON.stringify(payload));
        reducer(name, payload);
    }
}

try {
    let idx = parseInt(local('idx'), 10) || DEFAULT_BLOCK_INDEX; 
    let master = readActiveGeneration("master");
    // P1-2: a total generation-read failure is UNKNOWN, never a legitimately
    // empty day. Rows are withheld and the degradation is signalled through the
    // envelope's existing stepConflict channel (schema unchanged); the flash is
    // the authoritative observable.
    let masterReadable = (master !== null);
    if (!masterReadable) {
        flash(JSON.stringify({
            timestamp: Math.floor(Date.now() / 1000),
            generationId: global('TDS_Active_Generation') || null,
            component: "Sandbox",
            severity: "error",
            code: "ITINERARY_READ_UNKNOWN",
            tripId: null,
            details: { kind: "master" }
        }));
        master = [];
    }
    GLOBAL_MASTER_ARR = master;

    // A readable plan with no events still runs once: the car can be away from base.
    const isEmptyPlan = masterReadable && master.length === 0 && idx === DEFAULT_BLOCK_INDEX;
    if (idx > master.length && !isEmptyPlan) { 
        // REQ-5QUEUE-1: EOF is an empty-row envelope, never a bare token.
        // P1-2: an UNKNOWN master withholds rows and marks the degradation; a
        // genuinely empty day keeps stepConflict null.
        setLocal('block_queue', JSON.stringify({ schemaVersion: TYPED_QUEUE_SCHEMA_VERSION, rows: [], eof: true, skipIdxUntil: (master.length + EOF_SKIP_OFFSET), stepConflict: masterReadable ? null : UNREADABLE_PLAN_MENU, notifications: [] }));
        setLocal('is_drive_block', "false");
    } else {
        let nowSec = Math.floor(Date.now() / 1000);
        let incomingStatus = global('Current_Status') || "Idle";
        const localDayStart = localDayBoundaryUnix(nowSec);
        const localDayStartDate = new Date(localDayStart * MS_PER_SEC);
        const horizonDayStartUnix = new Date(localDayStartDate.getFullYear(), localDayStartDate.getMonth(), localDayStartDate.getDate() + EOD_HORIZON_DAYS).getTime() / MS_PER_SEC;
        const sevenDayHorizonSec = horizonDayStartUnix - EOD_HORIZON_INCLUSIVE_OFFSET_SECS;

        let resolvedStatus = incomingStatus;
        let isAtMeeting = false;
        let currentlyAtBase = false;
        // True when this pass worked out the status and base from the live
        // location. The reducer projects them to the globals only after this
        // script ends, so the planner below must use the resolved values.
        let liveStateResolved = false;

        if (incomingStatus === "Updating") {
            let uParts = (global('User_Loc') || "0,0").split(",");
            let uLat = parseFloat(uParts[0]) || 0; let uLng = parseFloat(uParts[1]) || 0;
            let activeLatch = global('Active_Geo_Latch') || "";
            let nextLatch = activeLatch; resolvedStatus = "Idle";

            let isAtBase = false; let activeBaseName = "Base"; let activeBaseId = "";

            if (uLat !== 0 && uLng !== 0) {
                let hCoords = (global('Home_Coords') || "0,0").split(",");
                let isAtHome = getDist(uLat, uLng, parseFloat(hCoords[0]), parseFloat(hCoords[1])) < SNAP_RADIUS_M;
                if (isAtHome) nextLatch = ""; 

                let isAtAdHocBase = false; let adHocRaw = global('AdHoc_Base') || "";
                if (!isAtHome && adHocRaw.indexOf("%") !== 0 && adHocRaw.length > MIN_RAW_DATA_LEN) {
                    let aParts = adHocRaw.split("~");
                    if (aParts.length >= MIN_ADHOC_FIELDS) {
                        let dA = getDist(uLat, uLng, parseFloat(aParts[ADHOC_FIELD_COORDS].split(",")[0]), parseFloat(aParts[ADHOC_FIELD_COORDS].split(",")[1]));
                        let isALatched = (activeLatch === "ADHOC~" + aParts[ADHOC_FIELD_COORDS] && dA < LATCH_RELEASE_RADIUS_M);
                        if (dA < SNAP_RADIUS_M || isALatched) { isAtAdHocBase = true; nextLatch = "ADHOC~" + aParts[ADHOC_FIELD_COORDS]; } 
                        else if (activeLatch === "ADHOC~" + aParts[ADHOC_FIELD_COORDS] && dA >= LATCH_RELEASE_RADIUS_M) {
                            if (nextLatch === activeLatch) nextLatch = "";
                        }
                    }
                }

                let baseData = readFile(DATA_ROOT + "TDS_Base_Geocodes.txt") || "";
                if (!isAtHome && !isAtAdHocBase && baseData.indexOf("%") !== 0 && baseData.length > MIN_RAW_DATA_LEN) {
                    let bases = baseData.split("|");
                    for (let b = 0; b < bases.length; b++) {
                        if (!bases[b]) continue; let parts = bases[b].split("~");
                        if (parts[0] === ALWAYS_ACTIVE_BASE_START && parts[1] === ALWAYS_ACTIVE_BASE_END) continue; 
                        let bStart = parseFloat(parts[0]); let bEnd = parseFloat(parts[1]);
                        let bId = parts[BASE_FIELD_ID];
                        if (bId) {
                            bEnd = getTrimmedEnd(bId, bEnd, bStart, trimmedEventsRaw);
                            bEnd = getTrimmedEnd(bId + "_OUT", bEnd, bStart, trimmedEventsRaw);
                        }
                        if (nowSec >= bStart && nowSec <= bEnd) {
                            let bCStr = parts[BASE_FIELD_COORDS] || "0,0";
                            let dB = getDist(uLat, uLng, parseFloat(bCStr.split(",")[0]), parseFloat(bCStr.split(",")[1]));
                            let isBLatched = (activeLatch === "BASE~" + bCStr && dB < LATCH_RELEASE_RADIUS_M);
                            if (dB < SNAP_RADIUS_M || isBLatched) { 
                                isAtBase = true; activeBaseName = parts[BASE_FIELD_NAME] || "Base"; activeBaseId = bId || "";
                                nextLatch = "BASE~" + bCStr; break; 
                            } 
                            else if (activeLatch === "BASE~" + bCStr && dB >= LATCH_RELEASE_RADIUS_M) {
                                if (nextLatch === activeLatch) nextLatch = "";
                            }
                        }
                    }
                }

                let nextMeet = master[0]; 
                if (!isAtHome && !isAtAdHocBase && nextMeet && nextMeet.coords && nextMeet.coords !== "0,0") {
                    let mCoords = nextMeet.coords.split(",");
                    let mStartSec = parseFloat(nextMeet.start) || 0;
                    let mEndSec = parseFloat(nextMeet.end) || 0;
                    let mId = getSafeId(nextMeet);
                    let dM = getDist(uLat, uLng, parseFloat(mCoords[0]), parseFloat(mCoords[1]));
                    
                    let isMLatched = (activeLatch === "MEET~" + mId && dM < LATCH_RELEASE_RADIUS_M);

                    if ((dM < BASE_DISTANCE_M || isMLatched) && nowSec >= (mStartSec - MEETING_LEAD_SECS) && nowSec <= mEndSec) {
                        isAtMeeting = true; nextLatch = "MEET~" + mId;
                    } else if (activeLatch === "MEET~" + mId && dM >= LATCH_RELEASE_RADIUS_M) {
                        if (nextLatch === activeLatch) nextLatch = "";
                    }
                }

                // With the car connected, the user has left the event that ended.
                if (isEndedEventLatch(nextLatch) && (global('Car_Connected') || "").toLowerCase() === "true") nextLatch = "";
                if (nextLatch !== activeLatch) setGlobal('Active_Geo_Latch', nextLatch);
                
                currentlyAtBase = (isAtHome || isAtAdHocBase || isAtBase);
                liveStateResolved = true;
                let prevAtBase = (global('User_At_Base') === "true");
                let oldItin = readActiveItinerarySafe();
                if (currentlyAtBase && !prevAtBase) {
                    // Phase 3 PR-B: stage OBSERVE_LIVE_BASE to the reducer. The reducer
                    // is the sole writer of TDS_Trip_State.json and tracks currentOrigin.
                    // Phase 6: the legacy User_At_Base/Base_Arrival_Unix writes are gone —
                    // the reducer's project() owns those projections post-commit.
                    stageReducerCommand('OBSERVE_LIVE_BASE', {
                        generationId: global('TDS_Active_Generation') || DEFAULT_GENERATION_ID,
                        at: nowSec
                    });
                    // Slice B (AC-5/0E): base arrival completes the active
                    // manual return. Read the reducer state, find the
                    // IN_PROGRESS/ARRIVED trip on TODAY's planning day (the
                    // manual return), and submit COMPLETE_TRIP so the trip
                    // lifecycle ends and the action lock can close downstream
                    // (B3). Other-day active trips and tomorrow's PLANNED
                    // trips are never touched by the reducer.
                    // manualReturnCompleted records the success signal.
                    let activeManualTrips = [];
                    try {
                        const stRaw = readFile(DATA_ROOT + "TDS_Trip_State.json") || "";
                        if (!stRaw) {
                            flash(JSON.stringify({ timestamp: Math.floor(Date.now() / 1000), generationId: global('TDS_Active_Generation') || null,
                                component: "Sandbox", severity: "warn", code: "TRIP_STATE_READ_FAILED", tripId: null, details: { path: DATA_ROOT + "TDS_Trip_State.json", reason: "empty" } }));
                        } else if (stRaw.indexOf("%") === 0) {
                            flash(JSON.stringify({ timestamp: Math.floor(Date.now() / 1000), generationId: global('TDS_Active_Generation') || null,
                                component: "Sandbox", severity: "warn", code: "TRIP_STATE_READ_FAILED", tripId: null, details: { path: DATA_ROOT + "TDS_Trip_State.json", reason: "unexpanded" } }));
                        }
                        if (stRaw) {
                            const st = JSON.parse(stRaw);
                            const trips = st.trips || {};
                            const todayLabel = localPlanningDay(nowSec);
                            Object.keys(trips).forEach(function (tid) {
                                const t = trips[tid];
                                if (t && (t.lifecycleState === 'IN_PROGRESS' || t.lifecycleState === 'ARRIVED') && (t.currentPlanningDay || t.planningDay) === todayLabel) {
                                    activeManualTrips.push(tid);
                                }
                            });
                        }
                    } catch (e) {
                        flash(JSON.stringify({ timestamp: Math.floor(Date.now() / 1000), generationId: global('TDS_Active_Generation') || null,
                            component: "Sandbox", severity: "warn", code: "TRIP_STATE_READ_FAILED", tripId: null, details: { reason: String(e && e.message || e) } }));
                    }
                    activeManualTrips.forEach(function (tid) {
                        const completionPayload = {
                            generationId: global('TDS_Active_Generation') || DEFAULT_GENERATION_ID,
                            tripId: tid,
                            at: nowSec,
                            planningDay: localPlanningDay(nowSec)
                        };
                        stageReducerCommand('COMPLETE_TRIP', completionPayload);
                    });
                } else if (!currentlyAtBase && prevAtBase) {
                    // Phase 6 (REQ-6STATE-3/4, SCN-6STATE-5/7): base departure clears
                    // base state via OBSERVE_BASE_LEAVE and records the actual departure
                    // of the active leg via OBSERVE_DEPARTURE (tripId from the head leg's
                    // targetEventId; cross-day diff authority, REQ-6STATE-4). project()
                    // owns the User_At_Base/Base_Arrival_Unix projections.
                    stageReducerCommand('OBSERVE_BASE_LEAVE', {
                        generationId: global('TDS_Active_Generation') || DEFAULT_GENERATION_ID,
                        at: nowSec
                    });
                    if (oldItin.length > 0 && oldItin[0].targetEventId) {
                        stageReducerCommand('OBSERVE_DEPARTURE', {
                            generationId: global('TDS_Active_Generation') || DEFAULT_GENERATION_ID,
                            tripId: oldItin[0].targetEventId,
                            at: nowSec,
                            planningDay: localPlanningDay(nowSec)
                        });
                    }
                }

                let pitStr = "";
                if (oldItin.length > 0) {
                    let aLeg = oldItin[0];
                    if (aLeg.pitstopState === 'true' || aLeg.pitstopState === 'forced' || aLeg.pitstopState === 'handled') {
                        pitStr = " (Pitstop)";
                    } else if (aLeg.pitstopState === 'end_of_day') {
                        pitStr = " (Heading Home)";
                    }
                }

                if (isAtMeeting) {
                    let mTitle = (master[0].title || "Meeting").replace(/^(Start:|End:)\s*/i, "");
                    resolvedStatus = "At " + mTitle; 
                }
                else if (isAtHome) resolvedStatus = "At Home";
                else if (isAtAdHocBase) resolvedStatus = "At Ad-Hoc Base";
                else if (isAtBase) resolvedStatus = (activeBaseName !== "Base" ? "At " + activeBaseName : "At Base"); 
                else {
                    let activeLeg = oldItin[0]; let leaveSec = 0; let legMode = "WALK"; let targetId = "";
                    if (activeLeg) { 
                        leaveSec = parseFloat(activeLeg.departUnix || activeLeg.time || activeLeg.apiTimeUnix || activeLeg.start || 0); 
                        legMode = (activeLeg.mode || "WALK").toUpperCase().trim(); 
                        targetId = activeLeg.targetEventId || "";
                    }
                    
                    let latestValidDepart = leaveSec + LATEST_DEPART_GRACE_SECS; 
                    if (targetId) {
                        const servedId = targetId.replace(PARKING_ID_PREFIX, "");
                        let tEv = master.find(e => getSafeId(e) === servedId);
                        if (tEv) latestValidDepart = forceSeconds(tEv.end) - (activeLeg.durationSecs || 0);
                    }

                    let isCarPaired = (global('Car_Connected') || "").toLowerCase() === "true";
                    // Next to the parked car, a planned drive has not started: it is not a lift.
                    const waitsAtCar = legMode === "DRIVE" && !isCarPaired
                        && distBetween(global('User_Loc') || UNUSABLE_COORDS, global('Car_Loc') || UNUSABLE_COORDS) <= CAR_RECOVERY_RADIUS_M;
                    if (!waitsAtCar && leaveSec > 0 && nowSec >= (leaveSec - DEPARTURE_WINDOW_SECS) && nowSec <= latestValidDepart) {
                        if (legMode === "DRIVE") resolvedStatus = isCarPaired ? ("Driving" + pitStr) : ("Lift" + pitStr);
                        else {
                            let modeDict = { "LIFT": "Lift", "WALK": "Walking", "TRANSIT": "Public Transport" };
                            resolvedStatus = (modeDict[legMode] || "Walking") + pitStr;
                        }
                        // FU2 (REQ-6FU-5, SCN-6FU-10/11): non-base-origin
                        // departure observation. A JIT head leg entering its
                        // departure window while the vehicle is already away
                        // (prevAtBase false — NOT a base-leave) has no other
                        // observation site, so complete REQ-6STATE-4 here.
                        // Once-per-leg guard: skip when the last departures[]
                        // record for this trip already matches the current
                        // planning day — prevents per-pass spam (the reducer
                        // only dedupes identical `at`) and a cross-pass
                        // double observation of a base-leave departure.
                        if (targetId && !currentlyAtBase && !prevAtBase) {
                            let departureRecordedToday = false;
                            try {
                                const stRaw = readFile(DATA_ROOT + "TDS_Trip_State.json") || "";
                                if (stRaw) {
                                    const st = JSON.parse(stRaw);
                                    const trip = (st.trips || {})[targetId];
                                    const deps = (trip && trip.departures) || [];
                                    const lastDep = deps[deps.length - 1];
                                    departureRecordedToday = !!(lastDep && lastDep.planningDay === localPlanningDay(nowSec));
                                }
                            } catch (e) {
                                flash(JSON.stringify({ timestamp: Math.floor(Date.now() / 1000), generationId: global('TDS_Active_Generation') || null,
                                    component: "Sandbox", severity: "warn", code: "TRIP_STATE_READ_FAILED", tripId: null, details: { reason: String(e && e.message || e) } }));
                            }
                            if (!departureRecordedToday) {
                                stageReducerCommand('OBSERVE_DEPARTURE', {
                                    generationId: global('TDS_Active_Generation') || DEFAULT_GENERATION_ID,
                                    tripId: targetId,
                                    at: nowSec,
                                    planningDay: localPlanningDay(nowSec)
                                });
                            }
                        }
                    } else resolvedStatus = "Idle";
                }
                stageReducerCommand('OBSERVE_STATUS', {
                    generationId: global('TDS_Active_Generation') || DEFAULT_GENERATION_ID,
                    status: resolvedStatus,
                    at: nowSec
                });
            }
        } else {
            currentlyAtBase = (global('User_At_Base') === "true");
            isAtMeeting = /(At )/i.test(incomingStatus) && !/(Home|Base)/i.test(incomingStatus);
        }

        const arrivedThisPass = liveStateResolved && currentlyAtBase && global('User_At_Base') !== "true";
        let baseArrivalUnix = arrivedThisPass ? nowSec : (parseInt(global('Base_Arrival_Unix'), 10) || nowSec);
        // A block after the first starts from the simulated end of the block
        // before it, never from the live location.
        const isContinuation = (local('tds_sim_next_idx') === String(idx));
        let snapLoc = snapCoords((isContinuation ? local('tds_sim_loc') : local('virtual_loc')) || "0,0", master, master[idx-1] ? master[idx-1].coords : null);
        let snapCar = snapCoords((isContinuation ? local('tds_sim_car') : local('vcar_loc')) || "0,0", master, null);

        let state = { time: forceSeconds(local(isContinuation ? 'tds_sim_time' : 'virtual_time')) || nowSec, loc: snapLoc.coords, carLoc: snapCar.coords, isStableOrigin: isContinuation || snapLoc.snapped };
        
        if (idx === 1 && !isContinuation) {
            state.time = Math.max(state.time, nowSec + SIM_MIN_ADVANCE_SECS);
        }

        let queue = []; let notifQueue = []; let blockMode = null; let skipIdx = idx; let stepConflict = "";
        // Slice B (AC-5/INV-0.4): tracks whether any real planned travel row
        // was enqueued this pass. The tail EOD return is legitimate only when
        // the day actually had planned travel; an observation-only day must
        // suppress it (REQ-INV0_4-1).
        let plannedEventSeen = false;
        // The event that the user has reached without a planned leg, and the
        // live position (for example the car park) near it.
        let liveArrival = null;
        // The planner snaps a live position to a place near it. A row for an arrival
        // needs the measured position, or it becomes a short walk to that place.
        const isLivePosition = function (coords) {
            const a = coords.split(","), b = (global('User_Loc') || "0,0").split(",");
            return getDist(parseFloat(a[0]), parseFloat(a[1]), parseFloat(b[0]), parseFloat(b[1])) < SNAP_RADIUS_M;
        };
        let stateHistory = {};

        // INV-0.1 / AC-1: every planned queue row must carry an explicit
        // Phase 5 (REQ-5QUEUE-1): every planned row is a TypedRow object inside
        // the block_queue JSON envelope; the Compiler JSON.parses it once inside
        // its JSlet. Policy/day/origin stay explicit row fields — never
        // reconstructed downstream from location, leg order, or event type.
        function toPosInt(v) { const n = parseInt(v, 10); return (isNaN(n) || n <= 0) ? null : n; }
        function toPosNum(v) { const n = parseFloat(v); return (isNaN(n) || n <= 0) ? null : n; }
        function toNumArr(v) {
            if (v === null || v === undefined || v === "") return [];
            const src = Array.isArray(v) ? v : String(v).split(",");
            const out = [];
            for (let k = 0; k < src.length; k++) {
                const n = parseInt(src[k], 10);
                if (!isNaN(n)) out.push(n);
            }
            return out;
        }
        function toBool(v) { return (v === true || v === "true"); }
        function toInt(v) { const n = parseInt(v, 10); return isNaN(n) ? 0 : n; }
        function toNum(v) { const n = parseFloat(v); return isNaN(n) ? 0 : n; }

        // INV-0.1: the planning engine owns departurePolicy. An empty policy
        // defaults to ASAP with a structured fallback flash (named code).
        function buildTypedRow(row) {
            let effectivePolicy = (row.departurePolicy || "").toString().toUpperCase().trim();
            if (!effectivePolicy) {
                flash(JSON.stringify({
                    timestamp: nowSec,
                    generationId: global('TDS_Active_Generation') || null,
                    component: "Sandbox",
                    severity: "WARN",
                    code: "DEPARTURE_POLICY_FALLBACK_USED",
                    tripId: row.evId || null,
                    details: { departurePolicy: null, rowType: row.rowType || "UNKNOWN", reconstructed: "ASAP" }
                }));
                effectivePolicy = "ASAP";
            }
            return {
                rowType: String(row.rowType || ""),
                title: String(row.title || ""),
                coords: String(row.coords || ""),
                mode: String(row.mode || ""),
                displayTime: toInt(row.displayTime),
                departTime: toInt(row.departTime),
                pitstopState: String(row.pitstopState || ""),
                apiTimeType: String(row.apiTimeType || ""),
                apiTimeUnix: toInt(row.apiTimeUnix),
                evId: String(row.evId || ""),
                evLoc: String(row.evLoc || ""),
                engineLateMins: toNum(row.engineLateMins),
                currentLegStable: toBool(row.currentLegStable),
                dropinStatusFlag: String(row.dropinStatusFlag || ""),
                safeDesc: String(row.safeDesc || ""),
                adHoc: toNumArr(row.adHoc),
                routeDurationSecs: toPosInt(row.routeDurationSecs),
                routeDistanceMiles: toPosNum(row.routeDistanceMiles),
                departurePolicy: effectivePolicy,
                planningDay: String(row.planningDay || chainPlanningDay || ""),
                originSource: String(row.originSource || ((queue.length === 0) ? passOriginSource : "CONFIRMED_LAST_DESTINATION"))
            };
        }

        function enqueueTypedRow(row) {
            const typed = buildTypedRow(row);
            // The car is already at the parking place of this target, so a drive has no use.
            if (typed.mode !== "DRIVE" && placesWithPark(master).some(function (p) { return p.coords === typed.coords && distBetween(state.carLoc, p.park) <= CAR_RECOVERY_RADIUS_M; })) typed.carParked = true;
            queue.push(typed);
        }
        
        let ignoredLateness = getOvr('Ignored_Lateness'); let ignoredWalks = getOvr('Ignored_Walks');

        let maxWalk = parseInt(global('Max_Walk_Meters'), 10) || DEFAULT_MAX_WALK_METERS; 
        let dailyWalkDist = parseInt(global('Daily_Walk_Meters'), 10) || DEFAULT_DAILY_WALK_METERS;
        let liveThreshold = parseInt(global('Live_Traffic_Threshold'), 10) || DEFAULT_LIVE_TRAFFIC_THRESHOLD_SECS;

        let defArrMins = parseInt(global('Arrival_Buffer_Mins'), 10) || DEFAULT_BUFFER_MINS; 
        let defDepMins = parseInt(global('Departure_Buffer_Mins'), 10) || DEFAULT_BUFFER_MINS; 

        // Slice D (REQ-5CACHE-1/2): read-only JSON cache readers. The Route
        // Cache Manager is the SOLE writer of TDS_Route_Cache.json and
        // Temp_Route_Cache.json (RULE-8E); this engine never mutates them. The
        // legacy RouteCache.txt / Temp_Route_Cache.txt projections were retired
        // in Slice D — JSON is the only format. Expired, nonpositive, malformed,
        // wrong-bucket, and key-mismatched entries are misses (SCN-5CACHE-3),
        // replicating the manager's CACHE_READ filter inline so getCachedTime
        // sees the identical envelope; every dropped entry emits reader-origin
        // CACHE_ENTRY_REJECTED LOG-17 (REQ-5LOG-1).
        const CACHE_MODE_WALK = "WALK";
        function sbRouteKey(o, d, m, bucket, dayClass) {
            return o + "~~" + d + "~~" + m + "~~" + (bucket === null ? "null" : bucket) + "~~" + dayClass;
        }
        function sbTempKey(o, d, m, apiUnix) {
            return o + "~~" + d + "~~" + m + "~~" + apiUnix;
        }
        function sbRejectCacheEntry(reason, key, extra) {
            flash(JSON.stringify({
                timestamp: Date.now(),
                generationId: global('TDS_Active_Generation') || null,
                component: "Sandbox",
                severity: "warn",
                code: "CACHE_ENTRY_REJECTED",
                tripId: null,
                details: Object.assign({ reason: reason, key: key }, extra || {})
            }));
        }
        function sbReadCacheJson(filePath, kind) {
            let raw = "";
            try { raw = readFile(filePath) || ""; } catch (e) { return null; }
            if (!raw) return null;
            try {
                let obj = JSON.parse(raw);
                if (!obj || obj.schemaVersion !== 1 || !obj.entries || typeof obj.entries !== "object") return null;
                let out = {};
                let keys = Object.keys(obj.entries);
                for (let i = 0; i < keys.length; i++) {
                    let e = obj.entries[keys[i]];
                    if (kind === "temp") {
                        if (!e || typeof e !== "object") { sbRejectCacheEntry("temp entry not an object", keys[i]); continue; }
                        if (typeof e.originCell !== "string" || typeof e.destinationCell !== "string" || typeof e.mode !== "string"
                            || typeof e.meanDurationSecs !== "number" || !isFinite(e.meanDurationSecs) || typeof e.sampleCount !== "number" || !isFinite(e.sampleCount)
                            || typeof e.m2 !== "number" || !isFinite(e.m2) || typeof e.distanceMiles !== "number" || !isFinite(e.distanceMiles)
                            || typeof e.apiUnix !== "number" || !isFinite(e.apiUnix) || typeof e.targetUnix !== "number" || !isFinite(e.targetUnix)
                            || e.dayClass === undefined || e.bucket === undefined
                            || (e.dayClass !== null && (typeof e.dayClass !== "number" || !isFinite(e.dayClass)))
                            || (e.bucket !== null && (typeof e.bucket !== "number" || !isFinite(e.bucket)))
                            || typeof e.createdAt !== "number" || typeof e.updatedAt !== "number") {
                            sbRejectCacheEntry("temp entry malformed fields", keys[i]); continue;
                        }
                        if (typeof e.expiresAt !== "number" || e.expiresAt <= nowSec) { sbRejectCacheEntry("temp entry expired", keys[i], { expiresAt: e.expiresAt }); continue; }
                        if (!(e.meanDurationSecs > 0)) { sbRejectCacheEntry("temp entry nonpositive duration", keys[i]); continue; }
                        if (sbTempKey(e.originCell, e.destinationCell, e.mode, e.apiUnix) !== keys[i]) { sbRejectCacheEntry("temp key mismatch", keys[i]); continue; }
                        out[keys[i]] = e;
                        continue;
                    }
                    // route kind: replicate rcmFilterRouteEntries exactly
                    if (!e || typeof e !== "object") { sbRejectCacheEntry("route entry not an object", keys[i]); continue; }
                    if (typeof e.originCell !== "string" || typeof e.destinationCell !== "string" || typeof e.mode !== "string"
                        || typeof e.meanDurationSecs !== "number" || !isFinite(e.meanDurationSecs) || typeof e.sampleCount !== "number" || !isFinite(e.sampleCount)
                        || typeof e.m2 !== "number" || !isFinite(e.m2) || typeof e.distanceMiles !== "number" || !isFinite(e.distanceMiles)
                        || typeof e.dayClass !== "number" || (e.bucket !== null && typeof e.bucket !== "number") || typeof e.createdAt !== "number" || typeof e.updatedAt !== "number") {
                        sbRejectCacheEntry("route entry malformed fields", keys[i]); continue;
                    }
                    if (e.mode === CACHE_MODE_WALK && e.bucket !== null) { sbRejectCacheEntry("walk entry must have null bucket", keys[i]); continue; }
                    if (e.mode !== CACHE_MODE_WALK && e.bucket === null) { sbRejectCacheEntry("non-walk entry must have numeric bucket", keys[i]); continue; }
                    if (typeof e.expiresAt !== "number" || e.expiresAt <= nowSec) { sbRejectCacheEntry("route entry expired", keys[i], { expiresAt: e.expiresAt }); continue; }
                    if (!(e.meanDurationSecs > 0)) { sbRejectCacheEntry("route entry nonpositive duration", keys[i]); continue; }
                    if (sbRouteKey(e.originCell, e.destinationCell, e.mode, e.bucket, e.dayClass) !== keys[i]) { sbRejectCacheEntry("route key/bucket mismatch", keys[i]); continue; }
                    out[keys[i]] = e;
                }
                return out;
            } catch (e) { return null; }
        }

        // Temp tier (session samples): fresh samples (pulled within the live
        // threshold) win the first getCachedTime pass; the tod/dayClass master
        // pass and the no-recency fallback keep the legacy semantics.
        let ramTier = [];
        let tempJson = sbReadCacheJson(DATA_ROOT + "Temp_Route_Cache.json", "temp");
        if (tempJson) {
            let tKeys = Object.keys(tempJson);
            for (let r = 0; r < tKeys.length; r++) {
                let e = tempJson[tKeys[r]];
                if (typeof e.meanDurationSecs !== "number" || !(e.meanDurationSecs > 0)
                    || typeof e.originCell !== "string" || typeof e.destinationCell !== "string" || typeof e.mode !== "string") continue;
                ramTier.push({ o: e.originCell, d: e.destinationCell, m: e.mode, dur: e.meanDurationSecs, dist: (typeof e.distanceMiles === "number") ? e.distanceMiles : 0, pulledSec: (typeof e.apiUnix === "number") ? e.apiUnix : 0 });
            }
        }

        // Master tier (Welford cache): mean/bucket/dayClass map 1:1 from the
        // JSON entry (bucket null -> legacy tod -999 sentinel for WALK).
        let ssdTier = [];
        let routeJson = sbReadCacheJson(DATA_ROOT + "TDS_Route_Cache.json", "route");
        if (routeJson) {
            let rKeys = Object.keys(routeJson);
            for (let s = 0; s < rKeys.length; s++) {
                let e = routeJson[rKeys[s]];
                if (typeof e.meanDurationSecs !== "number" || !(e.meanDurationSecs > 0)
                    || typeof e.originCell !== "string" || typeof e.destinationCell !== "string" || typeof e.mode !== "string") continue;
                ssdTier.push({ o: e.originCell, d: e.destinationCell, m: e.mode, meanDur: e.meanDurationSecs, updatedSec: (typeof e.updatedAt === "number") ? e.updatedAt : 0, tod: (e.bucket === null) ? TOD_UNSET_SENTINEL : e.bucket, dayType: (typeof e.dayClass === "number") ? e.dayClass : TOD_UNSET_SENTINEL });
            }
        }

        let simAtBase = false;
        let oldItin = readActiveItinerarySafe();

        const liveAtBase = liveStateResolved ? currentlyAtBase : (global('User_At_Base') === "true");
        const knownAway = liveStateResolved ? !currentlyAtBase : (global('User_At_Base') === "false");
        const currentStatus = (liveStateResolved ? resolvedStatus : (global('Current_Status') || "")).trim();
        const activeInProgress = !isContinuation && /^(Driving|Walking|Public Transport|Lift)/i.test(currentStatus);

        if (isContinuation) {
            simAtBase = (local('tds_sim_at_base') === "true");
        } else if (oldItin.length > 0) {
            let aLeg = oldItin[oldItin.length - 1];
            const priorLegAtBase = (aLeg.mode === "EOD_RETURN" || aLeg.pitstopState === "end_of_day") ? "true" : "false";
            if (activeInProgress) {
                simAtBase = false;
            } else if (liveAtBase) {
                if (priorLegAtBase === "false") {
                    flash(JSON.stringify({
                        timestamp: nowSec,
                        generationId: global('TDS_Active_Generation') || null,
                        component: "Sandbox",
                        severity: "WARN",
                        code: "LIVE_BASE_OVERRIDES_LEGACY_ORIGIN",
                        tripId: null,
                        details: { oldItinLength: oldItin.length, userAtBase: "true", priorSimAtBase: false }
                    }));
                }
                simAtBase = true;
            } else {
                // A known live "false" outranks the previous plan; the plan's
                // last leg is evidence only when the live value is not set.
                simAtBase = !knownAway && (priorLegAtBase === "true");
            }
        } else {
            simAtBase = liveAtBase;
        }

        // Slice A: explicit SCH-3 origin source for the head leg, derived
        // from pass state only — never from event-id suffix inference.
        let passOriginSource = "LEGACY_ITINERARY_FALLBACK";
        if (isContinuation) {
            passOriginSource = "CONFIRMED_LAST_DESTINATION";
        } else if (activeInProgress) {
            passOriginSource = "ACTIVE_PLANNED_TRIP";
        } else if (liveAtBase) {
            passOriginSource = "LIVE_BASE";
        } else if (oldItin.length === 0) {
            passOriginSource = "LIVE_LOCATION";
        } else if (simAtBase) {
            passOriginSource = "OVERNIGHT_BASE_RESET";
        }
        // Slice A: the chain's local planning day, seeded at the pass start
        // and overridden by the head event's own local day at loop entry.
        let chainPlanningDay = localPlanningDay(nowSec);

        // Phase 6 (REQ-6STATE-2): per-pass lateness-halt reset. Delivered as a
        // staged OBSERVE_LATENESS_HALT so the reducer owns latenessHalt and
        // project() owns the TDS_Lateness_Halt projection. This runs only after
        // the pass has read its live User_At_Base/Current_Status/Base_Arrival_Unix
        // inputs — a reducer commit here would otherwise re-project stale state
        // bytes over those inputs before they are consumed.
        stageReducerCommand('OBSERVE_LATENESS_HALT', { generationId: global('TDS_Active_Generation') || DEFAULT_GENERATION_ID, halt: false, at: nowSec });

        // INV-0.3: a fresh pass with a stale away itinerary and live base must
        // plan from the actual base coords, not from the stale virtual origin.
        // Only rebind for the first leg of this pass; chain math carries
        // state.loc forward after the first emission. The live base is a stable
        // origin, so the first leg is eligible for JIT planning.
        if (!isContinuation && oldItin.length > 0 && liveAtBase && !activeInProgress) {
            // The user is at the base that applies now. The simulated start is some
            // minutes later, when a stay can be over and the base is a different
            // place. At a base that is not the scheduled one, trust the location.
            const scheduledBase = getBase(nowSec).coords;
            const liveLoc = (global('User_Loc') || UNUSABLE_COORDS).trim();
            const hasLiveLoc = /^-?[\d.]+,-?[\d.]+$/.test(liveLoc) && liveLoc !== UNUSABLE_COORDS;
            state.loc = (hasLiveLoc && distBetween(liveLoc, scheduledBase) > LATCH_RELEASE_RADIUS_M) ? liveLoc : scheduledBase;
            state.isStableOrigin = true;
        }

        function getCachedTime(orig, dest, mode, targetUnix) {
            if (!orig || !dest || orig === "0,0" || dest === "0,0") return null;
            let isFuture = ((targetUnix - nowSec) > liveThreshold);
            if (!isFuture) {
                let bestRamDur = -1; let latestTimestamp = -1;
                for (let r = 0; r < ramTier.length; r++) {
                    let item = ramTier[r];
                    if (item.o === orig && item.d === dest && item.m === mode) {
                        if ((nowSec - item.pulledSec) <= liveThreshold && item.pulledSec > latestTimestamp && !isNaN(item.dur) && item.dur > 0 && item.dur <= SECONDS_PER_DAY) {
                            latestTimestamp = item.pulledSec; bestRamDur = item.dur;
                        }
                    }
                }
                if (bestRamDur !== -1) return bestRamDur; 
            }
            let d = new Date(targetUnix * 1000); let targetTod = (d.getHours() * MINUTES_PER_HOUR) + d.getMinutes(); let targetDayType = (d.getDay() === 0 || d.getDay() === 6) ? 1 : 0;
            if (mode === "WALK") {
                for (let w = ssdTier.length - 1; w >= 0; w--) {
                    if (ssdTier[w].o === orig && ssdTier[w].d === dest && ssdTier[w].m === mode && !isNaN(ssdTier[w].meanDur) && ssdTier[w].meanDur > 0) return ssdTier[w].meanDur;
                }
            } else {
                for (let s = ssdTier.length - 1; s >= 0; s--) {
                    let row = ssdTier[s];
                    if (row.o === orig && row.d === dest && row.m === mode) {
                        if (isNaN(row.meanDur) || row.meanDur <= 0 || row.meanDur > SECONDS_PER_DAY) continue;
                        if ((nowSec - row.updatedSec) < CACHE_RECENCY_WINDOW_SECS && row.updatedSec > 0) return row.meanDur;
                        if (row.tod !== TOD_UNSET_SENTINEL && row.dayType === targetDayType) {
                            let diff = Math.abs(targetTod - row.tod);
                            if (diff > TOD_WRAP_MINUTES) diff = TOD_DAY_MINUTES - diff;
                            if (diff <= TOD_BUCKET_TOLERANCE_MINUTES) return row.meanDur;
                        }
                    }
                }
            }
            let bestRamDur = -1; let latestTimestamp = -1;
            for (let r = 0; r < ramTier.length; r++) {
                let item = ramTier[r];
                if (item.o === orig && item.d === dest && item.m === mode) {
                    if (item.pulledSec > latestTimestamp && !isNaN(item.dur) && item.dur > 0 && item.dur <= SECONDS_PER_DAY) {
                        latestTimestamp = item.pulledSec; bestRamDur = item.dur;
                    }
                }
            }
            if (bestRamDur !== -1) return bestRamDur;
            return null;
        }

        function routeSecs(from, to, mode, atUnix) {
            return getCachedTime(from, to, mode, atUnix) || Math.round(distBetween(from, to) / getSpeed(mode));
        }

        // The travel time to a target. A drive to a parking place includes the way from there.
        function tripSecs(from, target, mode, atUnix) {
            if (mode !== "DRIVE" || !target.park) return routeSecs(from, target.coords, mode, atUnix);
            const driveSecs = routeSecs(from, target.park, mode, atUnix) + PARKING_DWELL_SECS;
            return driveSecs + routeSecs(target.park, target.coords, parkedOnwardMode(target), atUnix + driveSecs);
        }

        function eventTarget(ev) {
            const coords = ev.coords || UNUSABLE_COORDS;
            return { coords: coords, park: usablePark(ev.parkCoords, coords) };
        }

        function milesBetween(a, b) { return parseFloat((distBetween(a, b) * METERS_TO_MILES).toFixed(1)); }

        // A drive to a base with a parking place goes there first. The state moves to the
        // parking place, and the result is the mode of the leg from there to the base.
        function driveToBasePark(base, mode, returnId) {
            if (mode !== "DRIVE" || !base.park) return mode;
            const driveSecs = routeSecs(state.loc, base.park, mode, state.time);
            enqueueTypedRow({ rowType: "PARKING", title: "Parking: " + base.name, coords: base.park, mode: mode, displayTime: state.time, departTime: state.time + driveSecs, pitstopState: "false", apiTimeType: "DEPART", apiTimeUnix: state.time, evId: PARKING_ID_PREFIX + returnId, evLoc: base.name, engineLateMins: 0, currentLegStable: true, dropinStatusFlag: "none", safeDesc: "Parking", adHoc: [], routeDurationSecs: driveSecs, routeDistanceMiles: milesBetween(state.loc, base.park), departurePolicy: "ASAP" });
            state.time += driveSecs;
            state.loc = state.carLoc = base.park;
            return parkedOnwardMode(base);
        }

        function simulateChainArrival(startIndex, endIndex, startState, targetMode, skipEvId) {
            let sTime = startState.time; let sLoc = startState.loc; let sCarLoc = startState.carLoc;
            for (let m = startIndex; m <= endIndex; m++) {
                let sEv = master[m - 1]; let sEvId = getSafeId(sEv);
                if (skipEvId && sEvId === skipEvId) continue; 
                
                let sEvStart = forceSeconds(sEv.start); let sCoords = sEv.coords || "0,0"; let sDesc = sEv.desc || "";
                let isDepart = /(#leave|#depart)\b/i.test((sEv.title || "") + " " + sDesc);
                let sArrMatch = sDesc.match(/#arr:(\d+)/i); 
                let sDepMatch = sDesc.match(/(?:#dep:|#leave:)(\d+)/i);
                let sArrBuf = isDepart ? 0 : (sArrMatch ? parseInt(sArrMatch[1], 10) : defArrMins) * SECONDS_PER_MIN;
                let sDepBuf = isDepart ? 0 : (sDepMatch ? parseInt(sDepMatch[1], 10) : defDepMins) * SECONDS_PER_MIN;
                
                let travelSecs = 0; let recSecs = 0;
                const sTarget = eventTarget(sEv);
                const legMode = modeWithParkedCar(targetMode, sLoc, sTarget, sCarLoc);
                if (legMode === "DRIVE") {
                    let cDist = getDist(parseFloat(sLoc.split(",")[0]), parseFloat(sLoc.split(",")[1]), parseFloat(sCarLoc.split(",")[0]), parseFloat(sCarLoc.split(",")[1]));
                    if (cDist > CAR_RECOVERY_RADIUS_M) {
                        let cMode = getRecoveryMode(sLoc, sCarLoc, cDist);
                        recSecs = getCachedTime(sLoc, sCarLoc, cMode, sTime) || Math.round(cDist / getSpeed(cMode));
                        travelSecs += recSecs; sLoc = sCarLoc; 
                    }
                }
                let simRouteSecs = tripSecs(sLoc, sTarget, legMode, sTime + recSecs);
                travelSecs += simRouteSecs;
                
                let adHocObj = getRemainingStops(sEvId, sDesc, completedStopsRaw);
                travelSecs += adHocObj.secs;

                let testTime = sTime + travelSecs; // travelSecs already includes recSecs
                if (m === endIndex) return testTime;
                
                let sEvEnd = getTrimmedEnd(sEvId, forceSeconds(sEv.end), sEvStart, trimmedEventsRaw);
                let arr = sTime + travelSecs;
                let sIgnoredPref = getLatenessMode(sEvId, ignoredLateness);
                
                let doorTarget = isDepart ? (sEvStart + travelSecs) : (sEvStart - sArrBuf);

                if (sEv.isDropin) {
                    let openUnix = sTime;
                    let oMatch = sDesc.match(/#open:(\d{1,2}):?(\d{2})/i);
                    if (oMatch) {
                        let oD = new Date(sEvStart * 1000); oD.setHours(parseInt(oMatch[1], 10), parseInt(oMatch[2], 10), 0, 0);
                        openUnix = Math.floor(oD.getTime() / 1000);
                    }
                    sTime = Math.max(arr, openUnix) + (sEv.duration || 0) + sDepBuf;
                } else if (sIgnoredPref === "fixed") {
                    sTime = Math.max(arr, sEvEnd) + sDepBuf;
                } else {
                    sTime = Math.max(arr, doorTarget) + sArrBuf + (sEvEnd - sEvStart) + sDepBuf;
                }
                
                sLoc = sCoords; if (legMode === "DRIVE") sCarLoc = sTarget.park || sCoords; 
            }
            return sTime;
        }

        function simulateScenario(targetIdx, overrides) {
            let simTime = stateHistory[idx].time; let simLoc = stateHistory[idx].loc; let simCar = stateHistory[idx].carLoc;
            let targetResult = null; let maxDownstreamLate = 0;

            for (let m = idx; m <= master.length; m++) {
                let sEv = master[m - 1]; let sStart = forceSeconds(sEv.start); 
                let sId = getSafeId(sEv); let sCoords = sEv.coords || "0,0"; let sText = (sEv.title || "") + " " + (sEv.desc || "");
                let ov = overrides[m] || {};

                if (ov.skip || csvHasOccurrence(skippedEvents, sId) || hasExactOverride(sId, "skip")) continue;
                
                let sEnd = getTrimmedEnd(sId, forceSeconds(sEv.end), sStart, trimmedEventsRaw);
                if (ov.trimEnd) {
                    sEnd = Math.min(sEnd, ov.trimEnd);
                    if (sId.indexOf("_OUT") !== -1 || sId.indexOf("_IN") !== -1) {
                        sStart = Math.min(sStart, sEnd - 60);
                    }
                }

                let isDep = /(#leave|#depart)\b/i.test(sText);
                let arrM = (sEv.desc || "").match(/#arr:(\d+)/i); 
                let depM = (sEv.desc || "").match(/(?:#dep:|#leave:)(\d+)/i);
                let bufArr = isDep ? 0 : (arrM ? parseInt(arrM[1], 10) : defArrMins) * SECONDS_PER_MIN;
                let bufDep = isDep ? 0 : (depM ? parseInt(depM[1], 10) : defDepMins) * SECONDS_PER_MIN;
                
                let calc = calcMode(simLoc, sCoords, sEv.start ? sEv.start.toString() : "", sText, sId);
                const sTarget = eventTarget(sEv);
                let mode = modeWithParkedCar(ov.mode || calc.mode, simLoc, sTarget, simCar); let legSecs = 0;

                if (mode === "DRIVE") {
                    let dCar = getDist(parseFloat(simLoc.split(",")[0]), parseFloat(simLoc.split(",")[1]), parseFloat(simCar.split(",")[0]), parseFloat(simCar.split(",")[1]));
                    if (dCar > CAR_RECOVERY_RADIUS_M) {
                        let rMode = getRecoveryMode(simLoc, simCar, dCar);
                        legSecs += getCachedTime(simLoc, simCar, rMode, simTime) || Math.round(dCar / getSpeed(rMode));
                        simLoc = simCar;
                    }
                }

                legSecs += tripSecs(simLoc, sTarget, mode, simTime + legSecs);
                
                let adHocObj = getRemainingStops(sId, sEv.desc || "", completedStopsRaw);
                legSecs += adHocObj.secs;

                let doorArr = simTime + legSecs;
                let doorTarget = isDep ? (sStart + legSecs) : (sStart - bufArr);
                let stepLate = Math.max(0, Math.ceil((doorArr - doorTarget) / SECONDS_PER_MIN));

                if (m === targetIdx) targetResult = { arr: doorArr, late: stepLate };
                else if (m > targetIdx && stepLate > maxDownstreamLate) maxDownstreamLate = stepLate;

                let sIgnoredPref = getLatenessMode(sId, ignoredLateness);
                
                if (sEv.isDropin) {
                    let openUnix = simTime;
                    let oMatch = sText.match(/#open:(\d{1,2}):?(\d{2})/i);
                    if (oMatch) {
                        let oD = new Date(sStart * 1000); oD.setHours(parseInt(oMatch[1], 10), parseInt(oMatch[2], 10), 0, 0);
                        openUnix = Math.floor(oD.getTime() / 1000);
                    }
                    simTime = Math.max(doorArr, openUnix) + (sEv.duration || 0) + bufDep;
                } else if (sIgnoredPref === "fixed") {
                    simTime = Math.max(doorArr, sEnd) + bufDep;
                } else {
                    simTime = Math.max(doorArr, doorTarget) + bufArr + (sEnd - sStart) + bufDep;
                }
                
                simLoc = sCoords; if (mode === "DRIVE") simCar = sTarget.park || sCoords;
            }
            return { target: targetResult, maxSpill: maxDownstreamLate };
        }

        function buildSubEnvelope(titleStr, labelsArr, payloadsArr) {
            return JSON.stringify({ config: { notify: false }, menu: { title: titleStr, labels: labelsArr, s: payloadsArr } });
        }

        // Learned default modes applied this pass, by exact occurrence id.
        const appliedDefaultModes = {};

        for (let i = idx; i <= master.length; i++) {
            const blockModeAtEntry = blockMode;
            const dailyWalkAtEntry = dailyWalkDist;
            const wasDropin = master[i - 1].isDropin;
            let ev = master[i - 1]; let evStart = forceSeconds(ev.start); 
            let evCoords = ev.coords || "0,0"; const evTarget = eventTarget(ev); let evStartStr = ev.start ? ev.start.toString() : "";
            let evTitle = (ev.title || "Event").replace(/^(Start:|End:)\s*/i, "");
            let evId = getSafeId(ev);
            let evLoc = ev.loc || "Unknown Location"; let evDesc = ev.desc || "";
            let evText = evTitle + " " + evDesc;
            
            // The user is out of the car: the first leg of a live pass, away from the
            // base, with the car not paired. "Leave at once" is for travel between
            // events, so this leg waits until the event needs it. A paired car is the
            // evidence of travel: a travel status can come from the previous plan.
            const isOutOnFoot = i === idx && idx === 1 && !isContinuation && !simAtBase
                && (global('Car_Connected') || "").toLowerCase() !== "true";
            let isPrevBase = simAtBase || isOutOnFoot;
            let isEssential = ev.isEssential || /(#essential)/i.test(evText);

            let evEnd = getTrimmedEnd(evId, forceSeconds(ev.end), evStart, trimmedEventsRaw);
            let evDeadline = ev.deadline ? forceSeconds(ev.deadline) : evEnd;
            stateHistory[i] = { time: state.time, loc: state.loc, carLoc: state.carLoc };

            let distToEventDirect = getDist(parseFloat(state.loc.split(",")[0]), parseFloat(state.loc.split(",")[1]), parseFloat(evCoords.split(",")[0]), parseFloat(evCoords.split(",")[1]));
            let activeGeoLatch    = global('Active_Geo_Latch') || "";
            let isMeetingLatched  = (activeGeoLatch === "MEET~" + evId);

            // Slice A (AC-3/AC-7): the chain terminates at the local
            // planning-day boundary. The head leg is always planned, even
            // when it lands on the next local day (DST-late events); any
            // later event whose local day differs ends the chain with an EOD
            // return so tomorrow's rows survive for the next pass. No
            // cross-day chain propagation.
            let evPlanningDay = localPlanningDay(evStart);
            if (i === idx) {
                chainPlanningDay = evPlanningDay;
            } else if (chainPlanningDay !== evPlanningDay) {
                let activeBase = getBase(state.time);
                let distToBase = getDist(parseFloat(state.loc.split(",")[0]), parseFloat(state.loc.split(",")[1]), parseFloat(activeBase.coords.split(",")[0]), parseFloat(activeBase.coords.split(",")[1]));
                if (distToBase > BASE_DISTANCE_M) {
                    let eodModeB = modeWithParkedCar(calcMode(state.loc, activeBase.coords, "", "", "").mode, state.loc, activeBase, state.carLoc);
                    let carDistB = getDist(parseFloat(state.loc.split(",")[0]), parseFloat(state.loc.split(",")[1]), parseFloat(state.carLoc.split(",")[0]), parseFloat(state.carLoc.split(",")[1]));
                    if (carDistB > CAR_RECOVERY_RADIUS_M && eodModeB === "DRIVE") {
                        let recModeB = getRecoveryMode(state.loc, state.carLoc, carDistB);
                        let rTimeB = getCachedTime(state.loc, state.carLoc, recModeB, state.time) || Math.round(carDistB / getSpeed(recModeB));
                        enqueueTypedRow({ rowType: "RECOVERY", title: "Car", coords: state.carLoc, mode: recModeB, displayTime: state.time, departTime: (state.time + rTimeB), pitstopState: "false", apiTimeType: "DEPART", apiTimeUnix: state.time, evId: "REC_BND_" + evId, evLoc: state.carLoc, engineLateMins: 0, currentLegStable: false, dropinStatusFlag: "none", safeDesc: "Vehicle Retrieval", adHoc: [], departurePolicy: "ASAP", planningDay: chainPlanningDay });
                        state.time += rTimeB;
                        state.loc = state.carLoc;
                    }
                    eodModeB = driveToBasePark(activeBase, eodModeB, "EOD_BND_" + evId);
                    enqueueTypedRow({ rowType: "EOD_RETURN", title: activeBase.name, coords: activeBase.coords, mode: eodModeB, displayTime: state.time, departTime: (state.time + DURATION_ESTIMATE_SECS), pitstopState: "end_of_day", apiTimeType: "DEPART", apiTimeUnix: state.time, evId: "EOD_BND_" + evId, evLoc: activeBase.name, engineLateMins: 0, currentLegStable: true, dropinStatusFlag: "none", safeDesc: "Return Journey", adHoc: [], departurePolicy: "ASAP", planningDay: chainPlanningDay });
                    simAtBase = true;
                    state.loc = activeBase.coords;
                    if (eodModeB === "DRIVE") state.carLoc = activeBase.coords;
                    flash(JSON.stringify({
                        timestamp: nowSec,
                        generationId: global('TDS_Active_Generation') || null,
                        component: "Sandbox",
                        severity: "INFO",
                        code: "OVERNIGHT_BOUNDARY_CREATED",
                        tripId: null,
                        details: { boundaryDay: evPlanningDay, chainDay: chainPlanningDay, skipIdx: i }
                    }));
                }
                flash(JSON.stringify({
                    timestamp: nowSec,
                    generationId: global('TDS_Active_Generation') || null,
                    component: "Sandbox",
                    severity: "INFO",
                    code: "CROSS_DAY_CHAIN_REJECTED",
                    tripId: evId,
                    details: { boundaryDay: evPlanningDay, chainDay: chainPlanningDay, skipIdx: i }
                }));
                skipIdx = i;
                break;
            }

            // Observation marker is case-insensitive: cores like "walk_out"
            // carry the movement marker in lowercase while some sources emit
            // uppercase "_OUT" (legacy structural convention, not a suffix
            // inference). Match both so the observation row is enqueued and
            // the tail EOD return stays suppressed.
            if (evId.toUpperCase().indexOf("_OUT") !== -1 && (distToEventDirect < BASE_DISTANCE_M || isMeetingLatched)) {
                let sDepMatch = evDesc.match(/(?:#dep:|#leave:)(\d+)/i);
                let evDepBufSecs = (sDepMatch ? parseInt(sDepMatch[1], 10) : defDepMins) * SECONDS_PER_MIN;
                state.time = Math.max(state.time, evEnd) + evDepBufSecs;
                // A user who parked near the event has already arrived. A row with
                // the event coordinates would plan a walk in at the end of the stay,
                // so the row keeps the live position and makes no travel leg.
                let observedCoords = evCoords;
                if (isLivePosition(state.loc)) observedCoords = global('User_Loc');
                else if (liveArrival && liveArrival.coords === evCoords && queue.length === 0) observedCoords = liveArrival.from;
                state.loc = evCoords;
                simAtBase = false;
                skipIdx = i + 1;
                // Slice B (INV-0.4): represent the observed movement as an
                // observation row (WALK), not a planning instruction. The
                // pass must still emit a queue so downstream knows the user
                // moved, but the tail EOD return is suppressed below.
                enqueueTypedRow({ rowType: "WALK", title: evTitle, coords: observedCoords, mode: "WALK", displayTime: state.time, departTime: evEnd, pitstopState: "false", apiTimeType: "DEPART", apiTimeUnix: state.time, evId: evId, evLoc: evLoc, engineLateMins: 0, currentLegStable: true, dropinStatusFlag: "none", safeDesc: encodeURIComponent(evDesc), adHoc: [], departurePolicy: "JIT", planningDay: chainPlanningDay });
                // The end marker of a calendar stay (Alpha sets its deadline)
                // completes a planned day, so the EOD policy permits a return.
                if (/_OUT$/.test(evId) && forceSeconds(ev.deadline) > 0) plannedEventSeen = true;
                continue;
            }

            if (evStart > sevenDayHorizonSec) {
                let activeBase = getBase(state.time);
                let distToBase = getDist(parseFloat(state.loc.split(",")[0]), parseFloat(state.loc.split(",")[1]), parseFloat(activeBase.coords.split(",")[0]), parseFloat(activeBase.coords.split(",")[1]));

                if (distToBase > BASE_DISTANCE_M) {
                    let distToNextEv = getDist(parseFloat(state.loc.split(",")[0]), parseFloat(state.loc.split(",")[1]), parseFloat(evCoords.split(",")[0]), parseFloat(evCoords.split(",")[1]));
                    let timeGapSecs  = evStart - state.time;

                    if (distToNextEv > NEXT_EVENT_DISTANCE_M || timeGapSecs > RELEVANCE_WINDOW_SECS) {
                        let eodMode = calcMode(state.loc, activeBase.coords, "", "", "").mode;
                        let tailInheritedId = "EOD_EARLY_" + (master[i - 2] ? getSafeId(master[i - 2]) : "DEFAULT");

                        if (isCarAwayFrom(state.carLoc, activeBase)) eodMode = "DRIVE";
                        eodMode = modeWithParkedCar(eodMode, state.loc, activeBase, state.carLoc);

                        let carDistEOD = getDist(parseFloat(state.loc.split(",")[0]), parseFloat(state.loc.split(",")[1]), parseFloat(state.carLoc.split(",")[0]), parseFloat(state.carLoc.split(",")[1]));
                        if (eodMode === "DRIVE" && carDistEOD > CAR_RECOVERY_RADIUS_M) {
                            let recModeEOD = getRecoveryMode(state.loc, state.carLoc, carDistEOD);
                            let rTimeEOD = getCachedTime(state.loc, state.carLoc, recModeEOD, state.time) || Math.round(carDistEOD / getSpeed(recModeEOD));
                            
                            enqueueTypedRow({ rowType: "RECOVERY", title: "Car", coords: state.carLoc, mode: recModeEOD, displayTime: state.time, departTime: (state.time + rTimeEOD), pitstopState: "false", apiTimeType: "DEPART", apiTimeUnix: state.time, evId: "REC_" + tailInheritedId, evLoc: state.carLoc, engineLateMins: 0, currentLegStable: false, dropinStatusFlag: "none", safeDesc: "Vehicle Retrieval", adHoc: [], departurePolicy: "ASAP" });
                            state.time += rTimeEOD; 
                            state.loc = state.carLoc;
                        }

                        eodMode = driveToBasePark(activeBase, eodMode, tailInheritedId);
                        enqueueTypedRow({ rowType: "EOD_RETURN", title: activeBase.name, coords: activeBase.coords, mode: eodMode, displayTime: state.time, departTime: (state.time + DURATION_ESTIMATE_SECS), pitstopState: "end_of_day", apiTimeType: "DEPART", apiTimeUnix: state.time, evId: tailInheritedId, evLoc: activeBase.name, engineLateMins: 0, currentLegStable: true, dropinStatusFlag: "none", safeDesc: "Return Journey", adHoc: [], departurePolicy: "ASAP" });
                        state.loc = activeBase.coords;
                        if (eodMode === "DRIVE") state.carLoc = activeBase.coords;
                    } else state.loc = activeBase.coords;
                }
                 skipIdx = master.length + EOF_SKIP_OFFSET; break;
            }
            
            let isDepart = /(#leave|#depart)\b/i.test(evText);
            let arrMatch = evDesc.match(/#arr:(\d+)/i); 
            let depMatch = evDesc.match(/(?:#dep:|#leave:)(\d+)/i);
            let evArrBufSecs = isDepart ? 0 : (arrMatch ? parseInt(arrMatch[1], 10) : defArrMins) * SECONDS_PER_MIN;
            let evDepBufSecs = isDepart ? 0 : (depMatch ? parseInt(depMatch[1], 10) : defDepMins) * SECONDS_PER_MIN;
            
            let evStartTarget = isDepart ? evStart + (getDist(parseFloat(state.loc.split(",")[0]), parseFloat(state.loc.split(",")[1]), parseFloat(evCoords.split(",")[0]), parseFloat(evCoords.split(",")[1])) / getSpeed("DRIVE")) : evStart - evArrBufSecs;

            let isBypassed = ((csvHasOccurrence(ignoredLateness, evId) || hasExactOverride(evId, "ignoreLateness")) || /(#late)\b/i.test(evText));
            
            let openUnix = state.time;
            let closeUnix = CLOSE_UNSET_SENTINEL;
            let isAttachedDropin = false;
            let isNormalStrict = false;
            let leavesForDropin = false; // from the base, a drop-in has its own departure time
            // A drop-in belongs to its own day. From an earlier day it is planned
            // like a trip from the base: just before the next event on its day.
            const isLaterDayDropin = ev.isDropin && evStart > state.time && localPlanningDay(state.time) !== evPlanningDay;

            if (ev.isDropin) {
                let oMatch = evDesc.match(/#open:(\d{1,2}):?(\d{2})/i);
                if (oMatch) {
                    let oD = new Date(evStart * 1000); oD.setHours(parseInt(oMatch[1], 10), parseInt(oMatch[2], 10), 0, 0);
                    openUnix = Math.floor(oD.getTime() / 1000);
                }

                let cMatch = evDesc.match(/#close:(\d{1,2}):?(\d{2})/i);
                if (cMatch) {
                    let cD = new Date(evStart * 1000); cD.setHours(parseInt(cMatch[1], 10), parseInt(cMatch[2], 10), 0, 0);
                    closeUnix = Math.floor(cD.getTime() / 1000);
                }

                if (!isEssential) isBypassed = true;
                
                let nextStrict = null;
                for (let j = i + 1; j <= master.length; j++) { if (!master[j-1].isDropin) { nextStrict = master[j-1]; break; } }
                
                if (nextStrict) {
                    let nC = nextStrict.coords.split(",");
                    let sLocP = state.loc.split(",");
                    let ghostDriveSecs = Math.round(getDist(parseFloat(sLocP[0]), parseFloat(sLocP[1]), parseFloat(nC[0]), parseFloat(nC[1])) / getSpeed("DRIVE"));
                    let nArrMatch = (nextStrict.desc || "").match(/#arr:(\d+)/i);
                    let nArrBuf = nArrMatch ? (parseInt(nArrMatch[1], 10) * SECONDS_PER_MIN) : (defArrMins * SECONDS_PER_MIN);
                    
                    let ghostArrival = forceSeconds(nextStrict.start) - nArrBuf;
                    let ghostDepart = ghostArrival - ghostDriveSecs;
                    
                    if (evStart >= (ghostDepart - GHOST_ATTACH_GRACE_SECS) && evStart <= (ghostArrival + GHOST_ATTACH_GRACE_SECS)) {
                        isAttachedDropin = true;
                    }
                } else {
                    if (Math.abs(evStart - state.time) < GHOST_ATTACH_HORIZON_SECS) isAttachedDropin = true;
                }
                
                if (isAttachedDropin) {
                    if ((isPrevBase || isLaterDayDropin) && nextStrict) {
                        let nC = nextStrict.coords.split(",");
                        let eLocP = evCoords.split(",");
                        // A straight line is shorter than the road: use the known route when there is one.
                        const nextTarget = eventTarget(nextStrict);
                        let baseDriveSecs = (evTarget.park ? routeSecs(evCoords, evTarget.park, parkedOnwardMode(evTarget), forceSeconds(nextStrict.start)) : 0)
                            + ((evTarget.park || nextTarget.park) ? tripSecs(evTarget.park || evCoords, nextTarget, "DRIVE", forceSeconds(nextStrict.start)) : 0)
                            || getCachedTime(evCoords, nextStrict.coords, "DRIVE", forceSeconds(nextStrict.start))
                            || Math.round(getDist(parseFloat(eLocP[0]), parseFloat(eLocP[1]), parseFloat(nC[0]), parseFloat(nC[1])) / getSpeed("DRIVE"));
                        
                        let nArrMatch = (nextStrict.desc || "").match(/#arr:(\d+)/i);
                        let nArrBuf = nArrMatch ? (parseInt(nArrMatch[1], 10) * SECONDS_PER_MIN) : (defArrMins * SECONDS_PER_MIN);
                        let adHocObjDropin = getRemainingStops(evId, evDesc, completedStopsRaw);
                        
                        let strictAnchor = forceSeconds(nextStrict.start) - nArrBuf - baseDriveSecs - (ev.duration || 1800) - adHocObjDropin.secs - evDepBufSecs;
                        
                        evStartTarget = Math.min(strictAnchor, closeUnix - (ev.duration || 1800));
                        leavesForDropin = simAtBase;
                        
                        if (evStartTarget < openUnix && hasExactOverride(evId, "ignoreParadox")) {
                            evStartTarget = openUnix; // the user accepted the wait
                        } else if (evStartTarget < openUnix) {
                            let dayTag = getDayPrefix(evStart, nowSec);
                            let paradoxMenu = {
                                title: "⚠️ [" + dayTag + "] Early Drop-in Paradox: " + evTitle.replace(/[~|,]/g, ""),
                                labels: ["Skip Drop-in to save downstream Event", "Wait for open (Will make you late)"],
                                s: ["SKIP_EVENT|" + evId, "IGNORE_paradox|" + evId]
                            };
                            stepConflict = JSON.stringify({ config: { notify: true, notifyTitle: "Drop-in Paradox", notifyText: "Arriving before open breaks timeline." }, menu: paradoxMenu });
                            stageReducerCommand('OBSERVE_LATENESS_HALT', { generationId: global('TDS_Active_Generation') || DEFAULT_GENERATION_ID, halt: true, at: nowSec }); queue = []; skipIdx = idx; blockMode = null; break;
                        }
                    } else {
                        evStartTarget = closeUnix - (ev.duration || 0) - evArrBufSecs;
                        // Do not leave the base for a place that is still closed.
                        const travelSecs = tripSecs(state.loc, evTarget, "DRIVE", openUnix);
                        if (simAtBase && openUnix - travelSecs > state.time) { evStartTarget = openUnix; leavesForDropin = true; }
                    }
                    // On foot, wait for the calendar time, and not for the closing time
                    // or for an event on a later day.
                    if (isOutOnFoot && (!nextStrict || localPlanningDay(forceSeconds(nextStrict.start)) !== evPlanningDay)) {
                        evStartTarget = Math.min(evStartTarget, Math.max(evStart - evArrBufSecs, openUnix));
                    }
                } else {
                    evStartTarget = evStart - evArrBufSecs;
                    evStartTarget = Math.min(evStartTarget, closeUnix - (ev.duration || 0) - evArrBufSecs);
                    evStartTarget = Math.max(evStartTarget, openUnix);
                    isNormalStrict = true;
                    ev.isDropin = false; 
                }
            }

            // An accepted late start moves the end of the event, counted from the arrival.
            // While the user is still there, the event is over only at that later end.
            const acceptedLateness = csvHasOccurrence(ignoredLateness, evId) || hasExactOverride(evId, "ignoreLateness");
            // A default from the history is known by its route. At the event the origin is no longer
            // known, so the recorded arrival and the default for this destination decide.
            const learnedShift = !acceptedLateness && typeof sbArrivals[evId] === "number"
                && distToEventDirect < ARRIVAL_SKIP_RADIUS_M && hasShiftedDefaultTo(evId, evCoords);
            const endShifts = learnedShift || (acceptedLateness && getLatenessMode(evId, ignoredLateness) !== "fixed");
            const shiftedEndFrom = function (arrivedUnix) { return Math.max(arrivedUnix, evStartTarget) + evArrBufSecs + (evEnd - evStart); };
            if (endShifts && !ev.isDropin && sbArrivals[evId] < evEnd && distToEventDirect < ARRIVAL_SKIP_RADIUS_M) {
                evDeadline = Math.max(evDeadline, shiftedEndFrom(sbArrivals[evId]));
            }

            if (evDeadline <= state.time || csvHasOccurrence(skippedEvents, evId) || hasExactOverride(evId, "skip")) { skipIdx = i + 1; continue; }
            
            let routeToEv = calcMode(state.loc, evCoords, evStartStr, evText, evId);
            if (Object.prototype.hasOwnProperty.call(appliedDefaultModes, evId)) {
                routeToEv.mode = appliedDefaultModes[evId];
                routeToEv.isForced = true;
            }
            routeToEv.mode = modeWithParkedCar(routeToEv.mode, state.loc, evTarget, state.carLoc);
            const parksFirst = routeToEv.mode === "DRIVE" && evTarget.park !== "";
            if (routeToEv.isForced) isBypassed = true;

            let arrivalSkipRadius = routeToEv.isForced ? ARRIVAL_SKIP_FORCED_RADIUS_M : ARRIVAL_SKIP_RADIUS_M;

            if (!ev.isDropin && (distToEventDirect < arrivalSkipRadius || (isMeetingLatched && distToEventDirect < LATCH_RELEASE_RADIUS_M)) && (evStart - state.time) < ARRIVAL_SKIP_WINDOW_SECS && state.time < evDeadline) {
                if (isLivePosition(state.loc)) liveArrival = { coords: evCoords, from: global('User_Loc') };
                // The user is at the event, so it ends at its calendar time. Only an
                // accepted late start moves the end, and it counts from the arrival:
                // from the time of this pass, the end would move at each sync.
                if (endShifts) {
                    state.time = Math.max(state.time, shiftedEndFrom(sbArrivals[evId] || state.time)) + evDepBufSecs;
                } else state.time = Math.max(state.time, evEnd) + evDepBufSecs;
                state.loc = evCoords; 
                simAtBase = false;
                skipIdx = i + 1; continue;
            }

            if (!blockMode) blockMode = routeToEv.mode;

            let estTravelSecs = 0; let recWalkSecs = 0; let actualDriveDist = routeToEv.dist; 
            let originLeg = state.loc; let legWalkDist = 0;

            let carDist = getDist(parseFloat(state.loc.split(",")[0]), parseFloat(state.loc.split(",")[1]), parseFloat(state.carLoc.split(",")[0]), parseFloat(state.carLoc.split(",")[1]));

            if (routeToEv.mode === "DRIVE" && carDist > CAR_RECOVERY_RADIUS_M) {
                let recMode4 = getRecoveryMode(state.loc, state.carLoc, carDist);
                recWalkSecs = getCachedTime(state.loc, state.carLoc, recMode4, state.time) || Math.round(carDist / getSpeed(recMode4));
                estTravelSecs += recWalkSecs;
                actualDriveDist = getDist(parseFloat(state.carLoc.split(",")[0]), parseFloat(state.carLoc.split(",")[1]), parseFloat(evCoords.split(",")[0]), parseFloat(evCoords.split(",")[1]));
                originLeg = state.carLoc;
                if (recMode4 === "WALK") legWalkDist += carDist;
            } else if (routeToEv.mode === "WALK") { legWalkDist += routeToEv.dist; }

            let preGap = 0;
            if (ev.isDropin && isAttachedDropin && !isLaterDayDropin) {
                preGap = (openUnix > state.time) ? (openUnix - state.time) : 0;
            } else {
                preGap = evStartTarget - state.time;
            }

            let activeBase = getBase(state.time);
            let pitstopState = "false"; 

            // A temporary base (a logged stop, or a stay with no end marker) can
            // end before the day of the next event. The user then goes to the next
            // base when it ends, and does not wait there for that event.
            const isOvernightGap = function (fromUnix) {
                return evStartTarget - fromUnix >= OVERNIGHT_STAY_SECS && localPlanningDay(fromUnix) !== localPlanningDay(evStart);
            };
            const nextBase = baseAfterTemporary(activeBase, state.loc);
            if (nextBase && isOvernightGap(activeBase.end)) {
                state.time = Math.max(state.time, activeBase.end);
                preGap = evStartTarget - state.time;
                activeBase = nextBase;
            }
            // A skipped pitstop is a choice about a break in the day. It does not
            // cancel the return at the end of the day.
            const pitstopSkipped = !isOvernightGap(state.time)
                && (csvHasOccurrence(getOvr('Skipped_Pitstops'), evId) || hasExactOverride(evId, "pitstop", "skipped"));
            // With the car at the base, a walk ends there without a planned break.
            const walkEndsAtCar = isOutOnFoot && !isOvernightGap(state.time) && activeBase.coords !== UNUSABLE_COORDS
                && isCarAtBase(state.carLoc, activeBase)
                && !csvHasOccurrence(getOvr('Forced_Pitstops'), evId) && !hasExactOverride(evId, "pitstop", "forced");
            let distToBaseCheck = activeBase.coords !== UNUSABLE_COORDS ? getDist(parseFloat(state.loc.split(",")[0]), parseFloat(state.loc.split(",")[1]), parseFloat(activeBase.coords.split(",")[0]), parseFloat(activeBase.coords.split(",")[1])) : DIST_UNKNOWN_SENTINEL;
            
            if (preGap > 0 && activeBase.coords !== UNUSABLE_COORDS && distToBaseCheck > BASE_DISTANCE_M && !pitstopSkipped && !walkEndsAtCar) {
                let routeToBase = calcMode(state.loc, activeBase.coords, evStartStr, "", evId); let recTimeBase = 0;
                
                if (isCarAwayFrom(state.carLoc, activeBase)) routeToBase.mode = "DRIVE";
                routeToBase.mode = modeWithParkedCar(routeToBase.mode, state.loc, activeBase, state.carLoc);

                if (routeToBase.mode === "DRIVE" && carDist > CAR_RECOVERY_RADIUS_M) {
                    let cRecMode = getRecoveryMode(state.loc, state.carLoc, carDist);
                    recTimeBase = getCachedTime(state.loc, state.carLoc, cRecMode, state.time) || Math.round(carDist / getSpeed(cRecMode));
                }
                let timeToBase = activeBase.park ? tripSecs(routeToBase.mode === "DRIVE" ? state.carLoc : state.loc, activeBase, routeToBase.mode, state.time + recTimeBase) : getCachedTime(state.carLoc, activeBase.coords, routeToBase.mode, (state.time + recTimeBase)) || Math.round(routeToBase.dist / getSpeed(routeToBase.mode));
                
                let tempCarLoc = (routeToBase.mode === "DRIVE") ? (activeBase.park || activeBase.coords) : state.carLoc;
                let tempCarDist = getDist(parseFloat(activeBase.coords.split(",")[0]), parseFloat(activeBase.coords.split(",")[1]), parseFloat(tempCarLoc.split(",")[0]), parseFloat(tempCarLoc.split(",")[1]));
                
                let routeBaseToEv = calcMode(activeBase.coords, evCoords, evStartStr, evText, evId); let recTimeEv = 0;
                routeBaseToEv.mode = modeWithParkedCar(routeBaseToEv.mode, activeBase.coords, evTarget, tempCarLoc);
                let estPitLeave = state.time + recTimeBase + timeToBase + PITSTOP_BUFFER_SECS;
                if (routeBaseToEv.mode === "DRIVE" && tempCarDist > CAR_RECOVERY_RADIUS_M) {
                     let cRecMode2 = getRecoveryMode(activeBase.coords, tempCarLoc, tempCarDist);
                     recTimeEv = getCachedTime(activeBase.coords, tempCarLoc, cRecMode2, estPitLeave) || Math.round(tempCarDist / getSpeed(cRecMode2));
                }
                let timeBaseToEv = (evTarget.park && routeBaseToEv.mode === "DRIVE") ? tripSecs(tempCarLoc, evTarget, "DRIVE", estPitLeave + recTimeEv) : getCachedTime(tempCarLoc, evCoords, routeBaseToEv.mode, (estPitLeave + recTimeEv)) || Math.round(routeBaseToEv.dist / getSpeed(routeBaseToEv.mode));
                
                let totalDetour = recTimeBase + timeToBase + PITSTOP_BUFFER_SECS + recTimeEv + timeBaseToEv;
                let isForcedPitstop = (csvHasOccurrence(getOvr('Forced_Pitstops'), evId) || hasExactOverride(evId, "pitstop", "forced"));
                let isLongGap       = (preGap >= LONG_GAP_SECS); 

                // On foot, a break at the base is only an offer: the walk to the car
                // waits for the event. The plan adds the break when the car connects.
                // After an event that has ended, the user still has to go home.
                const breakIsOptional = isOutOnFoot && !isOvernightGap(state.time) && !isEndedEventLatch(activeGeoLatch);
                if (isForcedPitstop || (isLongGap && !breakIsOptional)) {
                    if ((state.time + totalDetour) > evStartTarget) { 
                        let dayTag = getDayPrefix(evStart, nowSec);
                        let safeEvTitle = evTitle.replace(/[~|,]/g, "");
                        let pitMenu = {
                            title: "⚠️ [" + dayTag + "] Pitstop Conflict: " + activeBase.name,
                            labels: ["Skip Pitstop & go straight to " + safeEvTitle, "Force Pitstop (Arrive " + Math.ceil((state.time + totalDetour - evStartTarget)/SECONDS_PER_MIN) + "m late)"],
                            s: ["SKIP_PITSTOP|" + evId, "FORCE_PITSTOP|" + evId]
                        };
                        stepConflict = JSON.stringify({ config: { notify: true, notifyTitle: "Pitstop Decision Required", notifyText: "Detour to " + activeBase.name + " causes lateness." }, menu: pitMenu });
                        stageReducerCommand('OBSERVE_LATENESS_HALT', { generationId: global('TDS_Active_Generation') || DEFAULT_GENERATION_ID, halt: true, at: nowSec }); break; 
                    }
                    
                    let simArr = state.time + recTimeBase + timeToBase;
                    let simDep = evStartTarget - timeBaseToEv;
                    let stayDuration = simDep - simArr;

                    if (i === idx && distToBaseCheck < BASE_DISTANCE_M) {
                        stayDuration = simDep - baseArrivalUnix;
                    }

                    // A long break in the day is a pitstop: the day ends only when the
                    // stay includes a night.
                    let isOvernight = stayDuration >= OVERNIGHT_STAY_SECS
                        && (localPlanningDay(simArr) !== localPlanningDay(simDep) || new Date(simArr * 1000).getHours() < NIGHT_END_HOUR);

                    let stopType     = isOvernight ? "EOD_RETURN" : "PITSTOP";
                    let stopIdPrefix = isOvernight ? "EOD_" : "PIT_";
                    let compositeId  = stopIdPrefix + evId; 
                    let stopDesc     = isOvernight ? "End of Day Return" : "Pitstop Break";
                    let pitFlag      = isOvernight ? "end_of_day" : "forced";

                    if (!blockMode) blockMode = routeToBase.mode;
                    if (routeToBase.mode === "DRIVE" && carDist > CAR_RECOVERY_RADIUS_M) {
                        let recMode3 = getRecoveryMode(state.loc, state.carLoc, carDist);
                        enqueueTypedRow({ rowType: "RECOVERY", title: "Car", coords: state.carLoc, mode: recMode3, displayTime: state.time, departTime: (state.time + recTimeBase), pitstopState: "false", apiTimeType: "DEPART", apiTimeUnix: state.time, evId: "REC_PIT_" + evId, evLoc: state.carLoc, engineLateMins: 0, currentLegStable: false, dropinStatusFlag: "none", safeDesc: "Vehicle Retrieval", adHoc: [], departurePolicy: "ASAP" });
                        state.time += recTimeBase; state.loc = state.carLoc;
                    }
                    
                    let currentLegStable = (i === idx) ? state.isStableOrigin.toString() : "true";
                    let stopPolicy = (stopType === "EOD_RETURN" || pitFlag === "forced" || pitstopState === "handled" || pitstopState === "forced") ? "ASAP" : "JIT";
                    if (routeToBase.mode === "DRIVE" && activeBase.park) {
                        routeToBase.mode = driveToBasePark(activeBase, routeToBase.mode, compositeId);
                        timeToBase = routeSecs(state.loc, activeBase.coords, routeToBase.mode, state.time);
                    }
                    enqueueTypedRow({ rowType: stopType, title: activeBase.name, coords: activeBase.coords, mode: routeToBase.mode, displayTime: evStart, departTime: (state.time + timeToBase), pitstopState: pitFlag, apiTimeType: "DEPART", apiTimeUnix: state.time, evId: compositeId, evLoc: activeBase.name, engineLateMins: 0, currentLegStable: currentLegStable, dropinStatusFlag: "none", safeDesc: stopDesc, adHoc: [], departurePolicy: stopPolicy });
                    state.loc = activeBase.coords; 
                    state.time += timeToBase + (isOvernight ? 0 : PITSTOP_BUFFER_SECS); 
                    if (routeToBase.mode === "DRIVE") state.carLoc = activeBase.coords;
                    pitstopState = "handled"; 
                    carDist = getDist(parseFloat(state.loc.split(",")[0]), parseFloat(state.loc.split(",")[1]), parseFloat(state.carLoc.split(",")[0]), parseFloat(state.carLoc.split(",")[1]));
                    
                    simAtBase = true;
                    skipIdx = i; break; 
                } else if (preGap >= totalDetour) pitstopState = "possible";
            }

            // [ID-2] Strict occurrence-ID parsing (inlined copy; canonical: ID_Parser.js).
            // Reject malformed/out-of-range IDs; rejected events are skipped.
            const parsedId = parseOccurrenceId(evId, "Sandbox");
            if (!parsedId.ok) { skipIdx = i + 1; continue; }
            const coreId = parsedId.coreId;
            let routeSig = originLeg + "^" + evCoords;
            let routineKey = coreId + "^" + routeSig; 
            let routeDefaults = getPrefs('Route_Defaults');

            if ((hasExactPref(coreId, routeSig, "IGNORELATENESS~fixed") || csvHasOccurrence(routeDefaults, routineKey + "^IGNORELATENESS~fixed")) && !csvHasOccurrence(ignoredLateness, evId) && !hasExactOverride(evId, "ignoreLateness")) {
                ignoredLateness += (ignoredLateness ? "," : "") + evId + "~fixed";
                notifQueue.push("Auto-Applied: " + evTitle + "|Routinely fixing end time based on history.|TDS_CLEAR_DEFAULT|" + routineKey + "^IGNORELATENESS~fixed|" + coreId);
            } else if ((hasExactPref(coreId, routeSig, "IGNORELATENESS~shifted") || csvHasOccurrence(routeDefaults, routineKey + "^IGNORELATENESS~shifted")) && !csvHasOccurrence(ignoredLateness, evId) && !hasExactOverride(evId, "ignoreLateness")) {
                ignoredLateness += (ignoredLateness ? "," : "") + evId + "~shifted";
                notifQueue.push("Auto-Applied: " + evTitle + "|Routinely accepting lateness based on history.|TDS_CLEAR_DEFAULT|" + routineKey + "^IGNORELATENESS~shifted|" + coreId);
            }
            if ((hasExactPref(coreId, routeSig, "IGNOREWALK") || csvHasOccurrence(routeDefaults, routineKey + "^IGNOREWALK")) && !csvHasOccurrence(ignoredWalks, evId) && !hasExactOverride(evId, "ignoreWalk")) {
                ignoredWalks += (ignoredWalks ? "," : "") + evId;
                notifQueue.push("Auto-Applied: " + evTitle + "|Routinely ignoring walk limits based on history.|TDS_CLEAR_DEFAULT|" + routineKey + "^IGNOREWALK|" + coreId);
            }
            
            // With a parking place, the route is the drive to it. The onward leg follows it.
            let onwardMode = ""; let onwardSecs = 0;
            if (parksFirst) {
                actualDriveDist = distBetween(originLeg, evTarget.park);
                onwardMode = parkedOnwardMode(evTarget);
                onwardSecs = routeSecs(evTarget.park, evCoords, onwardMode, state.time + recWalkSecs);
                estTravelSecs += PARKING_DWELL_SECS + onwardSecs;
                if (onwardMode === "WALK") legWalkDist += distBetween(evTarget.park, evCoords);
            }
            let routeTimeSecs = getCachedTime(originLeg, parksFirst ? evTarget.park : evCoords, routeToEv.mode, (state.time + recWalkSecs)) || Math.round(actualDriveDist / getSpeed(routeToEv.mode));
            estTravelSecs += routeTimeSecs;
            dailyWalkDist += legWalkDist;

            let adHocObj = getRemainingStops(evId, evDesc, completedStopsRaw);
            estTravelSecs += adHocObj.secs;
            
            if (dailyWalkDist > maxWalk && !csvHasOccurrence(ignoredWalks, evId) && !hasExactOverride(evId, "ignoreWalk") && legWalkDist > 0) { 
                let dayTag = getDayPrefix(evStart, nowSec);
                let walkMenu = {
                    title: "🚶 [" + dayTag + "] Walk Limit Exceeded (" + Math.round(dailyWalkDist) + "m)",
                    labels: ["Convert leg to Lift", "Ignore limit for today"],
                    s: ["LIFT|" + evId, "IGNORE_WALK|" + evId]
                };
                stepConflict = JSON.stringify({ config: { notify: true, notifyTitle: "Walk Limit Reached", notifyText: "Daily walking threshold breached." }, menu: walkMenu });
                stageReducerCommand('OBSERVE_LATENESS_HALT', { generationId: global('TDS_Active_Generation') || DEFAULT_GENERATION_ID, halt: true, at: nowSec }); break; 
            }

            let testTargetTime = state.time + estTravelSecs;

            // The user is still at the base and would arrive after the end of an event
            // that is in progress. The user can keep it: #essential, #late, or the
            // lateness choice.
            const acceptsLateness = isEssential || csvHasOccurrence(ignoredLateness, evId) || hasExactOverride(evId, "ignoreLateness") || /(#late)\b/i.test(evText);
            const isEndOfMissedStay = sbMissedStayId !== "" && evId === sbMissedStayId + "_OUT";
            if (isEndOfMissedStay || (queue.length === 0 && !isContinuation && simAtBase && !ev.isDropin && !acceptsLateness && evStart <= nowSec
                && evDeadline - evStart >= MISSED_EVENT_MIN_SECS && testTargetTime >= evDeadline)) {
                if (/_IN$/.test(evId)) sbMissedStayId = evId.replace(/_IN$/, "");
                flash(JSON.stringify({ timestamp: nowSec, generationId: global('TDS_Active_Generation') || null,
                    component: "Sandbox", severity: "INFO", code: "ENDED_EVENT_NOT_PLANNED", tripId: evId,
                    details: { arriveUnix: testTargetTime, endUnix: evDeadline } }));
                blockMode = blockModeAtEntry;
                dailyWalkDist = dailyWalkAtEntry;
                skipIdx = i + 1; continue;
            }
            let currentLegStable = (i === idx) ? state.isStableOrigin.toString() : "true";
            
            if (currentLegStable === "false" && i === idx) isBypassed = true;

            let trueDepartureTime;
            if (ev.isDropin && isAttachedDropin) {
                // Stop padding must appear exactly once: estTravelSecs already
                // carries adHocObj.secs into testTargetTime (and actualArrival),
                // so it is NOT re-added to the departure gap (AGENTS.md:
                // stopPadSecs may not be added to both leg duration and the
                // forward-propagation gap).
                if ((isPrevBase || isLaterDayDropin) && evStartTarget > testTargetTime) {
                    let actualArrival = Math.max(testTargetTime, Math.max(openUnix, evStartTarget));
                    trueDepartureTime = actualArrival + (ev.duration || 0) + evDepBufSecs;
                } else {
                    let actualArrival = Math.max(testTargetTime, openUnix);
                    trueDepartureTime = actualArrival + (ev.duration || 0) + evDepBufSecs;
                }
            } else {
                let finalIgnoredPref = getLatenessMode(evId, ignoredLateness);
                if (finalIgnoredPref === "fixed") {
                    trueDepartureTime = Math.max(testTargetTime, evEnd) + evDepBufSecs;
                } else {
                    trueDepartureTime = Math.max(testTargetTime, evStartTarget) + evArrBufSecs + (evEnd - evStart) + evDepBufSecs;
                }
            }

            let lookAheadLate = 0;
            if (ev.isDropin && isAttachedDropin && !isBypassed) {
                let simTime = trueDepartureTime; 
                let simLoc = evCoords;
                for (let k = i + 1; k <= master.length; k++) {
                    let nEv = master[k-1];
                    if (nEv.isDropin || csvHasOccurrence(skippedEvents, getSafeId(nEv)) || hasExactOverride(getSafeId(nEv), "skip") || /(#late)\b/i.test(nEv.desc)) continue; 
                    
                    let nDist = getDist(parseFloat(simLoc.split(",")[0]), parseFloat(simLoc.split(",")[1]), parseFloat(nEv.coords.split(",")[0]), parseFloat(nEv.coords.split(",")[1]));
                    let nTravel = Math.round(nDist / getSpeed("DRIVE")); 
                    simTime += nTravel;
                    
                    let nTarget = forceSeconds(nEv.start) - (defArrMins * SECONDS_PER_MIN);
                    if (simTime > nTarget) {
                        lookAheadLate = Math.ceil((simTime - nTarget) / SECONDS_PER_MIN);
                    }
                    break; 
                }
            }

            let doorTarget = isDepart ? (evStart + estTravelSecs) : evStartTarget;
            let rawDeltaMins = Math.ceil((testTargetTime - doorTarget) / SECONDS_PER_MIN);
            let timeGapFromNow = evStart - nowSec;
            let engineLateMins = (timeGapFromNow <= RELEVANCE_WINDOW_SECS && Math.abs(rawDeltaMins) <= RAW_DELTA_BOUND_MINS) ? Math.max(0, rawDeltaMins) : 0;
            
            if (lookAheadLate > engineLateMins) engineLateMins = lookAheadLate;

            if ((testTargetTime > doorTarget || lookAheadLate > 0) && engineLateMins > 0 && !isBypassed) { 
                let dayTag = getDayPrefix(evStart, nowSec);
                let safeUIEvTitle = evTitle.replace(/[~|,]/g, "");
                
                let latenessStr = "";
                if (lookAheadLate > 0 && rawDeltaMins <= 0) {
                    latenessStr = "Projected +" + lookAheadLate + "m late for NEXT strict event";
                } else {
                    let actualLateMins = Math.ceil((testTargetTime - doorTarget) / SECONDS_PER_MIN);
                    let remBufferMins = Math.floor((doorTarget - testTargetTime) / SECONDS_PER_MIN);
                    latenessStr = (remBufferMins > 0) ? ("Buffer: " + remBufferMins + "m") : ("No buffer, " + Math.max(0, actualLateMins) + "m late");
                }
                
                let lateHeaderStr = "⚠️ [" + dayTag + "] " + safeUIEvTitle + " (" + latenessStr + ")";
                
                let defMode = "";
                if (hasExactPref(coreId, routeSig, "LIFT") || csvHasOccurrence(routeDefaults, routineKey + "^LIFT")) defMode = "LIFT";
                else if (hasExactPref(coreId, routeSig, "WALK") || csvHasOccurrence(routeDefaults, routineKey + "^WALK")) defMode = "WALK";
                else if (hasExactPref(coreId, routeSig, "DRIVE") || csvHasOccurrence(routeDefaults, routineKey + "^DRIVE")) defMode = "DRIVE";
                else if (hasExactPref(coreId, routeSig, "TRANSIT") || csvHasOccurrence(routeDefaults, routineKey + "^TRANSIT")) defMode = "TRANSIT";
                
                if (defMode !== "") {
                    let notifText = "Auto-selected " + defMode + " based on your routine history.";
                    let clrAction = "TDS_CLEAR_DEFAULT|" + routineKey + "^" + defMode;
                    notifQueue.push("Auto-Routed: " + safeUIEvTitle + "|" + notifText + "|" + clrAction + "|" + coreId);
                    
                    // Plan this leg again from the same start state, now in the
                    // learned mode, so its times and queue row agree.
                    appliedDefaultModes[evId] = defMode;
                    blockMode = blockModeAtEntry;
                    dailyWalkDist = dailyWalkAtEntry;
                    ev.isDropin = wasDropin;
                    i--;
                    continue;
                }
                
                if (!isBypassed) {
                    let rawOptions = [];
                    let tailId = getSafeId(master[master.length - 1]);
                    
                    let bountyQueue = [];
                    function getFlag(modeName) {
                        let isCached = getCachedTime(originLeg, evCoords, modeName, state.time) !== null;
                        if (!isCached) {
                            bountyQueue.push(originLeg + "~" + evCoords + "~" + modeName);
                            return " (No Data)";
                        }
                        return "";
                    }
                    
                    let currentStateObj = { time: state.time, loc: state.loc, carLoc: state.carLoc };
                    let tArr = simulateChainArrival(i, i, currentStateObj, "TRANSIT", null); let tLate = Math.max(0, Math.ceil((tArr - doorTarget) / SECONDS_PER_MIN));
                    if (routeToEv.mode === "DRIVE") {
                        rawOptions.push({ label: "Park & take Transit" + getFlag("TRANSIT"), payload: "TRANSIT|" + evId + "|" + routeSig, late: tLate });
                        let wArr = simulateChainArrival(i, i, currentStateObj, "WALK", null); let wLate = Math.max(0, Math.ceil((wArr - doorTarget) / SECONDS_PER_MIN));
                        rawOptions.push({ label: "Park & Walk from here" + getFlag("WALK"), payload: "WALK|" + evId + "|" + routeSig, late: wLate });
                    } else {
                        rawOptions.push({ label: "Take Transit instead" + getFlag("TRANSIT"), payload: "TRANSIT|" + evId + "|" + routeSig, late: tLate });
                        let lArr = simulateChainArrival(i, i, currentStateObj, "LIFT", null); let lLate = Math.max(0, Math.ceil((lArr - doorTarget) / SECONDS_PER_MIN));
                        rawOptions.push({ label: "Take Lift instead" + getFlag("LIFT"), payload: "LIFT|" + evId + "|" + routeSig, late: lLate });
                        let dArr = simulateChainArrival(i, i, currentStateObj, "DRIVE", null); let dLate = Math.max(0, Math.ceil((dArr - doorTarget) / SECONDS_PER_MIN));
                        rawOptions.push({ label: "Get Car now & Drive" + getFlag("DRIVE"), payload: "DRIVE_CHAIN|" + evId + "~" + tailId + "|" + routeSig, late: dLate });
                    }

                    let spamTracker = global('API_Spam_Tracker') || "";
                    let newTracker = []; let bMap = {};
                    if (spamTracker) {
                        let stP = spamTracker.split(",");
                        for(let x=0; x<stP.length; x++) { if(stP[x]) { let hp = stP[x].split("="); bMap[hp[0]] = parseInt(hp[1]); } }
                    }
                    
                    let triggerFetch = [];
                    for(let b=0; b<bountyQueue.length; b++) {
                        let key = bountyQueue[b];
                        bMap[key] = (bMap[key] || 0) + 1;
                        if (bMap[key] >= DAY_GROUP_DUPE_LIMIT) triggerFetch.push(key);
                    }
                    
                    for (let key in bMap) newTracker.push(key + "=" + bMap[key]);
                    setGlobal('API_Spam_Tracker', newTracker.join(","));
                    if (triggerFetch.length > 0) setLocal('api_bounty_queue', triggerFetch.join("|"));

                    let deltaThreshold = LATENESS_DELTA_MINS;

                    for (let k = i - 1; k >= idx; k--) {
                        let pEv = master[k - 1]; let pId = getSafeId(pEv); 
                        let pTitle = (pEv.title || "step").replace(/^(Start:|End:)\s*/i, "").replace(/[~|,]/g, "");
                        let pIsEssential = pEv.isEssential || /(#essential)/i.test((pEv.title || "") + " " + (pEv.desc || ""));
                        
                        if (routeToEv.mode !== "DRIVE") {
                            let cArrD = simulateChainArrival(k, i, currentStateObj, "DRIVE", null); let cLateD = Math.max(0, Math.ceil((cArrD - doorTarget) / SECONDS_PER_MIN));
                            rawOptions.push({ label: "Get Car before " + pTitle + " & Drive", payload: "DRIVE_CHAIN|" + pId + "~" + tailId, late: cLateD });
                        }
                        
                        if (!(pIsEssential && !isEssential)) {
                            let simSkip = simulateScenario(i, { [k]: { skip: true } });
                            if (simSkip.target && simSkip.target.late < engineLateMins) {
                                let globalLateReduction = engineLateMins - Math.max(simSkip.target.late, simSkip.maxSpill);
                                if (simSkip.target.late === 0 || globalLateReduction >= deltaThreshold) {
                                    rawOptions.push({ label: "Skip '" + pTitle + "' entirely", payload: "SKIP_EVENT|" + pId, late: simSkip.target.late });
                                }
                            }
                        }
                        
                        let pEnd = getTrimmedEnd(pId, forceSeconds(pEv.end), forceSeconds(pEv.start), trimmedEventsRaw);
                        let evalStart = forceSeconds(pEv.start);
                        if (pId.indexOf("_OUT") !== -1) evalStart = Math.min(nowSec, forceSeconds(pEv.start) - EARLY_EOD_EVAL_WINDOW_SECS); 

                        let deadDrop = pEnd - ((engineLateMins - Math.max(0, Math.ceil((simulateChainArrival(k, i, currentStateObj, routeToEv.mode, pId) - doorTarget) / SECONDS_PER_MIN))) * SECONDS_PER_MIN);

                        if (deadDrop < pEnd && deadDrop > evalStart) {
                            let simTrim = simulateScenario(i, { [k]: { trimEnd: deadDrop } });
                            if (simTrim.target && simTrim.target.late < engineLateMins) {
                                let globalLateReduction = engineLateMins - Math.max(simTrim.target.late, simTrim.maxSpill);
                                if (simTrim.target.late === 0 || globalLateReduction >= deltaThreshold) {
                                    let dObj = new Date(deadDrop * 1000);
                                    let timeStr = ("0" + dObj.getHours()).slice(-TWO_DIGIT_PAD_WIDTH) + ":" + ("0" + dObj.getMinutes()).slice(-TWO_DIGIT_PAD_WIDTH);
                                    rawOptions.push({ label: "Leave '" + pTitle + "' early at " + timeStr, payload: "TRIM_EVENT|" + pId + "~" + deadDrop, late: simTrim.target.late });
                                }
                            }
                        }
                    }
                    
                    let uniqueOptsMap = {}; let validOptions = [];
                    for(let optIdx = 0; optIdx < rawOptions.length; optIdx++) {
                        let opt = rawOptions[optIdx];
                        if (opt.late < engineLateMins) {
                            if (!uniqueOptsMap[opt.payload] || uniqueOptsMap[opt.payload].late > opt.late) uniqueOptsMap[opt.payload] = opt;
                        }
                    }
                    for (let key in uniqueOptsMap) validOptions.push(uniqueOptsMap[key]);
                    validOptions.sort(function(a, b) { return a.late - b.late; });

                    let rootMenu = { title: lateHeaderStr, labels: [], s: [] };
                    
                    if (validOptions.length > 0) {
                        let best = validOptions[0];
                        rootMenu.labels.push("[★ BEST FIX] " + best.label + " (" + (best.late === 0 ? "On Time" : "+" + best.late + "m") + ")");
                        rootMenu.s.push(best.payload);
                    }
                    if (validOptions.length > 1) {
                        let runner = validOptions[1];
                        rootMenu.labels.push("[RUNNER UP] " + runner.label + " (" + (runner.late === 0 ? "On Time" : "+" + runner.late + "m") + ")");
                        rootMenu.s.push(runner.payload);
                    }
                    if (validOptions.length > 2) {
                        let subOpts = { title: "Alternative Options", labels: [], s: [] };
                        for (let j = 2; j < validOptions.length; j++) {
                            subOpts.labels.push(validOptions[j].label + " (" + (validOptions[j].late === 0 ? "On Time" : "+" + validOptions[j].late + "m") + ")");
                            subOpts.s.push(validOptions[j].payload);
                        }
                        rootMenu.labels.push("📂 Browse " + (validOptions.length - 2) + " other options...");
                        rootMenu.s.push(buildSubEnvelope("Alternative Options", subOpts.labels, subOpts.s));
                    }

                    let acceptSubLabels = ["Keep End Time Fixed (Shorter Event)", "Push End Time Later (Maintain Duration)"];
                    let acceptSubPayloads = ["IGNORELATENESS|" + evId + "~fixed|" + routeSig, "IGNORELATENESS|" + evId + "~shifted|" + routeSig];
                    
                    rootMenu.labels.push("Accept Lateness (" + latenessStr + ")");
                    rootMenu.s.push(buildSubEnvelope("Lateness Resolution", acceptSubLabels, acceptSubPayloads));
                    rootMenu.labels.push("Cancel '" + safeUIEvTitle + "'");
                    rootMenu.s.push("SKIP_EVENT|" + evId);
                    rootMenu.labels.push("🛑 Halt Engine (Manual Calendar Fix)");
                    rootMenu.s.push("HALT_ENGINE");

                    stepConflict = JSON.stringify({ config: { notify: true, notifyTitle: "⚠️ Late: " + safeUIEvTitle, notifyText: "Projected: " + latenessStr }, menu: rootMenu });
                    stageReducerCommand('OBSERVE_LATENESS_HALT', { generationId: global('TDS_Active_Generation') || DEFAULT_GENERATION_ID, halt: true, at: nowSec }); queue = []; skipIdx = idx; blockMode = null; break; 
                } 
            }

            if (routeToEv.mode !== blockMode && queue.length > 0 && pitstopState !== "handled" && routeToEv.dist > BLOCK_BREAK_RADIUS_M) break;

            // Never leave today for an event on a later day: the walk to the car
            // and the drive both wait until that event needs them.
            const leavesLaterDay = isOvernightGap(state.time);
            const latestLeave = (isDepart ? evStart : (ev.isDropin && isAttachedDropin) ? Math.max(openUnix, evStartTarget) : evStartTarget) - (isDepart ? recWalkSecs : estTravelSecs);
            const waitsOnFoot = isOutOnFoot && latestLeave - state.time > DEPARTURE_WINDOW_SECS;
            if (routeToEv.mode === "DRIVE" && carDist > CAR_RECOVERY_RADIUS_M) {
                if (leavesLaterDay) state.time = Math.max(state.time, evStartTarget - estTravelSecs);
                else if (waitsOnFoot) state.time = latestLeave;
                let recMode5 = getRecoveryMode(state.loc, state.carLoc, carDist);
                let rTime = getCachedTime(state.loc, state.carLoc, recMode5, state.time) || Math.round(carDist / getSpeed(recMode5));
                enqueueTypedRow({ rowType: "RECOVERY", title: "Car", coords: state.carLoc, mode: recMode5, displayTime: state.time, departTime: (state.time + rTime), pitstopState: "false", apiTimeType: "DEPART", apiTimeUnix: state.time, evId: "REC_EV_" + evId, evLoc: state.carLoc, engineLateMins: 0, currentLegStable: false, dropinStatusFlag: "none", safeDesc: "Vehicle Retrieval", adHoc: [], departurePolicy: (leavesLaterDay || waitsOnFoot) ? "JIT" : "ASAP" });
                state.time += rTime; state.loc = state.carLoc; 
            }

            let apiTimeType = "DEPART"; 
            let apiTimeUnix = state.time;
            
            if (isPrevBase || leavesLaterDay) {
                if (isDepart) {
                    apiTimeUnix = Math.max(state.time, evStart);
                } else if (ev.isDropin && isAttachedDropin) {
                    apiTimeUnix = Math.max(state.time, Math.max(openUnix, evStartTarget) - estTravelSecs);
                } else {
                    apiTimeUnix = Math.max(state.time, evStartTarget - estTravelSecs);
                }
            } else {
                apiTimeUnix = state.time;
            }
            
            let isWithinTravelWindow = false;
            let windowStartLimit = (isDepart ? evStart : evStartTarget) - DEPARTURE_WINDOW_SECS;
            let windowEndLimit = evEnd;
            if (nowSec >= windowStartLimit && nowSec <= windowEndLimit) isWithinTravelWindow = true;

            if (i === 1 && idx === 1 && !isContinuation && isWithinTravelWindow && (resolvedStatus.indexOf("Driving") !== -1 || resolvedStatus.indexOf("Walking") !== -1 || resolvedStatus.indexOf("Public Transport") !== -1 || resolvedStatus.indexOf("Lift") !== -1)) {
                apiTimeType = "ACTIVE_TRAVEL";
            }

            let holdUntil = parseInt(global('TDS_Hold_Until'), 10) || HOLD_UNTIL_UNSET_SECS;
            if (i === idx && !isContinuation && holdUntil > nowSec) {
                trueDepartureTime = Math.max(trueDepartureTime, holdUntil);
            }

            let displayTime = (ev.isDropin && isAttachedDropin) ? Math.max(state.time, openUnix) : evStart;
            let safeDesc = encodeURIComponent(evDesc);
            let dropinStatusFlag = (ev.isDropin && isAttachedDropin) ? "attached_dropin" : (isNormalStrict ? "detached_strict" : "none");
            
            const legPolicy = (() => {
                if (pitstopState === "end_of_day") return "ASAP";
                if (waitsOnFoot) return "JIT";
                if (apiTimeType === "ACTIVE_TRAVEL" || activeInProgress || trueDepartureTime <= nowSec) return "ASAP";
                if (leavesLaterDay) return "JIT";
                if (!simAtBase) return "ASAP";
                if (dropinStatusFlag === "attached_dropin") return leavesForDropin ? "JIT" : "ASAP";
                if (currentLegStable === "false" || pitstopState === "forced") return "ASAP";
                return "JIT";
            })();

            // INV-0.7 (C2): the EVENT row carries the leg's route metrics in
            // columns 17 (durationSecs) / 18 (distanceMiles) so the Compiler
            // can consume positive Sandbox metrics before any local estimate.
            // Only positive metrics are exported: a route duration that cannot
            // be established stays empty (never "0") so the Compiler's fallback
            // tiers or zero-duration rejection handle it.
            let routeDistMiles = parseFloat((actualDriveDist * METERS_TO_MILES).toFixed(1));
            let legDurCol = (routeTimeSecs > 0) ? String(routeTimeSecs) : "";
            let legDistCol = (routeDistMiles > 0) ? String(routeDistMiles) : "";
            let rowMode = routeToEv.mode; let rowPolicy = legPolicy; let rowStable = currentLegStable;
            if (parksFirst) {
                // The time to be at the parking place: the Compiler counts back from it with the real route.
                const arriveTarget = (ev.isDropin && isAttachedDropin) ? Math.max(openUnix, evStartTarget) : evStartTarget;
                const parkBy = isDepart ? evStart + routeTimeSecs : arriveTarget - onwardSecs - PARKING_DWELL_SECS - adHocObj.secs;
                enqueueTypedRow({ rowType: "PARKING", title: "Parking: " + evTitle, coords: evTarget.park, mode: "DRIVE", displayTime: displayTime, departTime: Math.max(apiTimeUnix + routeTimeSecs, parkBy), pitstopState: "false", apiTimeType: apiTimeType, apiTimeUnix: apiTimeUnix, evId: PARKING_ID_PREFIX + evId, evLoc: evLoc, engineLateMins: 0, currentLegStable: currentLegStable, dropinStatusFlag: "none", safeDesc: /(#charge|charging)/i.test(evText) ? encodeURIComponent("#charge") : "Parking", adHoc: [], routeDurationSecs: legDurCol, routeDistanceMiles: legDistCol, departurePolicy: legPolicy });
                apiTimeUnix += routeTimeSecs + PARKING_DWELL_SECS; apiTimeType = "DEPART";
                rowMode = onwardMode; rowPolicy = "ASAP"; rowStable = "true";
                legDurCol = String(onwardSecs); legDistCol = String(milesBetween(evTarget.park, evCoords));
            }
            enqueueTypedRow({ rowType: "EVENT", title: evTitle, coords: evCoords, mode: rowMode, displayTime: displayTime, departTime: trueDepartureTime, pitstopState: pitstopState, apiTimeType: apiTimeType, apiTimeUnix: apiTimeUnix, evId: evId, evLoc: evLoc, engineLateMins: engineLateMins, currentLegStable: rowStable, dropinStatusFlag: dropinStatusFlag, safeDesc: safeDesc, adHoc: adHocObj.arr, routeDurationSecs: legDurCol, routeDistanceMiles: legDistCol, departurePolicy: rowPolicy });
            plannedEventSeen = true;

            if (i === idx) state.isStableOrigin = false;
            state.loc = evCoords; state.time = trueDepartureTime;
            if (routeToEv.mode === "DRIVE") state.carLoc = evTarget.park || evCoords;
            simAtBase = false;
            skipIdx = i + 1; 
        }

        if (isEmptyPlan) skipIdx = master.length + EOF_SKIP_OFFSET;

        if (skipIdx > master.length && stepConflict === "") {
            let eodBase = getBase(state.time);
            // No later event: a temporary base here ends with a return.
            const afterBase = baseAfterTemporary(eodBase, state.loc);
            if (afterBase) { state.time = Math.max(state.time, eodBase.end); eodBase = afterBase; }
            // INV-0.4 vehicle rule: a car away from base must come back, also
            // after an unplanned trip. A walk with the car at base makes no return.
            const isCarAway = state.carLoc !== UNUSABLE_COORDS && eodBase.coords !== UNUSABLE_COORDS && isCarAwayFrom(state.carLoc, eodBase);
            if (!plannedEventSeen && !isCarAway) {
                // Slice B (REQ-INV0_4-1): unplanned empty-day movement must
                // not create a return. No planned travel was enqueued this
                // pass, so a tail EOD return would be synthetic.
                flash(JSON.stringify({
                    timestamp: nowSec,
                    generationId: global('TDS_Active_Generation') || null,
                    component: "Sandbox",
                    severity: "INFO",
                    code: "SYNTHETIC_RETURN_SUPPRESSED",
                    tripId: null,
                    details: { reason: "observation-only day; no planned travel", queueRows: queue.length }
                }));
            } else {
            let distToEndBase = getDist(parseFloat(state.loc.split(",")[0]), parseFloat(state.loc.split(",")[1]), parseFloat(eodBase.coords.split(",")[0]), parseFloat(eodBase.coords.split(",")[1]));
            
            if (distToEndBase > CAR_RECOVERY_RADIUS_M) {
                let eodMode = calcMode(state.loc, eodBase.coords, "", "", "").mode;
                let finalAnchorId = "EOD_FINAL_" + (master.length > 0 ? getSafeId(master[master.length - 1]) : "DEFAULT");

                if (isCarAwayFrom(state.carLoc, eodBase)) eodMode = "DRIVE";
                eodMode = modeWithParkedCar(eodMode, state.loc, eodBase, state.carLoc);

                let carDistEOD = getDist(parseFloat(state.loc.split(",")[0]), parseFloat(state.loc.split(",")[1]), parseFloat(state.carLoc.split(",")[0]), parseFloat(state.carLoc.split(",")[1]));
                if (eodMode === "DRIVE" && carDistEOD > CAR_RECOVERY_RADIUS_M) {
                    let recModeEOD = getRecoveryMode(state.loc, state.carLoc, carDistEOD);
                    let rTimeEOD = getCachedTime(state.loc, state.carLoc, recModeEOD, state.time) || Math.round(carDistEOD / getSpeed(recModeEOD));
                    enqueueTypedRow({ rowType: "RECOVERY", title: "Car", coords: state.carLoc, mode: recModeEOD, displayTime: state.time, departTime: (state.time + rTimeEOD), pitstopState: "false", apiTimeType: "DEPART", apiTimeUnix: state.time, evId: "REC_EOD_FINAL", evLoc: state.carLoc, engineLateMins: 0, currentLegStable: false, dropinStatusFlag: "none", safeDesc: "Vehicle Retrieval", adHoc: [], departurePolicy: "ASAP" });
                    state.time += rTimeEOD; 
                    state.loc = state.carLoc;
                }

                eodMode = driveToBasePark(eodBase, eodMode, finalAnchorId);
                enqueueTypedRow({ rowType: "EOD_RETURN", title: eodBase.name, coords: eodBase.coords, mode: eodMode, displayTime: state.time, departTime: (state.time + DURATION_ESTIMATE_SECS), pitstopState: "end_of_day", apiTimeType: "DEPART", apiTimeUnix: state.time, evId: finalAnchorId, evLoc: eodBase.name, engineLateMins: 0, currentLegStable: true, dropinStatusFlag: "none", safeDesc: "Return Journey", adHoc: [], departurePolicy: "ASAP" });
                simAtBase = true;
            }
            }
        }

        // FU1 (REQ-6FU-1): one REDUCER_BATCH envelope per pass. In the serial
        // Tasker model only the final par1/par2 reaches TDS_State_Command, so
        // every observation staged this pass (arrival/leave, COMPLETE_TRIP,
        // OBSERVE_STATUS, lateness resets) is delivered as one ordered batch.
        // The harness shim already applied them synchronously, so the envelope
        // is staged WITHOUT a reducer call (never double-apply).
        if (stagedReducerCommands.length > 0) {
            setLocal('par1', 'REDUCER_BATCH');
            setLocal('par2', JSON.stringify({
                generationId: global('TDS_Active_Generation') || null,
                commands: stagedReducerCommands
            }));
        }
        stagedReducerCommands = [];

        // The next block of this pass starts where this block ended. The
        // index binds the state to that block, so a new pass never reads it.
        const hasConflict = (stepConflict !== "");
        setLocal('tds_sim_next_idx', hasConflict ? "" : String(skipIdx));
        setLocal('tds_sim_time', String(state.time));
        setLocal('tds_sim_loc', state.loc);
        setLocal('tds_sim_car', state.carLoc);
        setLocal('tds_sim_at_base', simAtBase ? "true" : "false");

        // REQ-5QUEUE-1: the typed queue envelope — rows, EOF flag and the
        // skip/conflict/notification controls travel as one JSON document.
        // Tasker Variable Split never processes it; the Compiler parses it.
        setLocal('block_queue', JSON.stringify({
            schemaVersion: TYPED_QUEUE_SCHEMA_VERSION,
            rows: queue,
            eof: hasConflict, // an unresolved conflict ends the block loop
            skipIdxUntil: skipIdx,
            stepConflict: (stepConflict === "") ? null : stepConflict,
            notifications: notifQueue
        }));
        setLocal('is_drive_block', (blockMode === "DRIVE") ? "true" : "false");
    }
} catch(e) { flash(JSON.stringify({ timestamp: Math.floor(Date.now() / 1000), generationId: global('TDS_Active_Generation') || null,
        component: "Sandbox", severity: "error", code: "SANDBOX_CRASH", tripId: null, details: { message: String(e && e.message || e) } })); }
