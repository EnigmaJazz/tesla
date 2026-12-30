// TESLA_CONFIG.json (gitignored) overrides device setup; see TESLA_CONFIG.example.json.
// The anchor path Tasker/Tesla/ is the Tasker install root.
var TESLA_CFG = {};
try { TESLA_CFG = JSON.parse(readFile("Tasker/Tesla/TESLA_CONFIG.json") || "{}"); } catch (e) { TESLA_CFG = {}; }
var DATA_ROOT = (TESLA_CFG && typeof TESLA_CFG.dataRoot === "string" && TESLA_CFG.dataRoot) || "Tasker/Tesla/Data/";
// Normalize: a dataRoot without a trailing slash would silently concatenate into
// invalid paths (R4-WARNING on the extraction refactor).
if (DATA_ROOT.charAt(DATA_ROOT.length - 1) !== "/") { DATA_ROOT += "/"; }

// ==========================================
// SCRIPT 4: UNIFIED COMPILER (v24.18)
// Translates multiple #stop:XX delays into physical Calendar travel blocks.
// Publishes the committed generation through the Generation_Publisher and
// exports pending stops for Tasker UI integration.
// [V24.18] Merged V24.17 Tasker-safe dummy array injection ("IGNORE")
//          while preserving V24.16 conflict detection, Hold/Flush JIT,
//          active-travel fallback recalculation, and stop padding behaviour.
// ==========================================

const SECONDS_PER_DAY = 86400;
// Named dwell/buffer constants (AGENTS.md: no magic numbers).
const MIN_DWELL_SECS = 60;          // hardFloor minimum dwell after arrival
const PITSTOP_MIN_DWELL_SECS = 1800; // pitstop minimum dwell
const BUFFER_UNSET_SENTINEL = 9999; // leg.actualBuffer unset sentinel
const DEFAULT_BUFFER_MINS = 5;      // Arrival/Departure_Buffer_Mins fallback (minutes)

// Phase 2: travel leg types whose route duration must be positive before
// publication. Zero-duration synthetic or placeholder legs are rejected.
const TRAVEL_API_TYPES = { DEPART: true, ARRIVE: true, ACTIVE_TRAVEL: true };

// INV-0.7: route distance conversion from metres to statute miles.
const METERS_TO_MILES = 0.000621371;
// Actionability relevance window: departures more than 18 hours out are not
// candidates for the depart-changed signal (named deadline, never a raw delta).
const RELEVANCE_WINDOW_SECS = 64800;
// Phase 4 Slice B (REQ-4SESSION-2): legacy lock freshness window for the
// migration-only fallback when the session store is absent/unreadable.
const LOCK_FRESH_SECS = 7200;

// Phase 5 (REQ-5QUEUE-1): typed queue envelope contract. block_queue is one
// JSON document {schemaVersion,rows,eof,skipIdxUntil,stepConflict,notifications};
// the Compiler JSON.parses it once inside its JSlet — Tasker Variable Split
// never processes it. Malformed JSON, an unsupported schema, or any invalid
// row rejects the whole queue without compiling partial rows (TYPED_QUEUE_REJECTED).
const TYPED_QUEUE_SCHEMA_VERSION = 1;
const TYPED_QUEUE_DAY_RE = /^\d{4}-\d{2}-\d{2}$/;

// Unit-conversion and leg-default constants (AGENTS.md: no magic numbers).
const SECONDS_PER_MIN = 60;             // minutes -> seconds
const MILES_DECIMAL_PLACES = 3;         // short local-estimate distance precision
const ARRIVAL_EVENT_ID_SUFFIX = "_IN";
const PARKING_ROW_TYPE = "PARKING";     // the drive to a parking place; its departTime is the time to be there
const PLANNED_WAIT_SECS = 600;          // a longer wait before a leg to the car or the parking place is a planned one
const OVERNIGHT_GAP_SECS = 18000; // 5 h: the planner uses the same limit for an overnight stay
const DEFAULT_DROPIN_DURATION_SECS = 0; // master event duration unset fallback
const HOLD_UNTIL_UNSET_SECS = 0;        // TDS_Hold_Until unset fallback

function isValidTypedRow(row) {
    return !!row && typeof row === "object"
        && typeof row.rowType === "string" && row.rowType !== ""
        && typeof row.evId === "string" && row.evId !== ""
        && typeof row.title === "string"
        && typeof row.coords === "string"
        && typeof row.evLoc === "string"
        && typeof row.mode === "string"
        && typeof row.displayTime === "number"
        && typeof row.departTime === "number"
        && typeof row.pitstopState === "string"
        && typeof row.apiTimeType === "string"
        && typeof row.apiTimeUnix === "number"
        && typeof row.engineLateMins === "number"
        && typeof row.currentLegStable === "boolean"
        && typeof row.dropinStatusFlag === "string"
        && typeof row.safeDesc === "string"
        && Array.isArray(row.adHoc)
        && (row.routeDurationSecs === null || (typeof row.routeDurationSecs === "number" && row.routeDurationSecs > 0))
        && (row.routeDistanceMiles === null || (typeof row.routeDistanceMiles === "number" && row.routeDistanceMiles > 0))
        && (row.departurePolicy === "ASAP" || row.departurePolicy === "JIT")
        && typeof row.planningDay === "string"
        && (row.planningDay === "" || TYPED_QUEUE_DAY_RE.test(row.planningDay))
        && typeof row.originSource === "string";
}

function parseQueueEnvelope(raw) {
    let env = null;
    try { env = JSON.parse(raw); } catch (e) { env = null; }
    if (!env || env.schemaVersion !== TYPED_QUEUE_SCHEMA_VERSION || !Array.isArray(env.rows)) return null;
    // REQ-5QUEUE-1 (SCN-5QUEUE-1): controls MUST retain exact values.
    // eof is a boolean; skipIdxUntil is a non-negative integer;
    // stepConflict is null or a non-empty string; notifications is an array.
    if (typeof env.eof !== "boolean") return null;
    if (typeof env.skipIdxUntil !== "number" || !isFinite(env.skipIdxUntil) || env.skipIdxUntil < 0 || Math.floor(env.skipIdxUntil) !== env.skipIdxUntil) return null;
    if (env.stepConflict !== null && (typeof env.stepConflict !== "string" || env.stepConflict === "")) return null;
    if (!Array.isArray(env.notifications)) return null;
    for (let r = 0; r < env.rows.length; r++) {
        if (!isValidTypedRow(env.rows[r])) return null;
    }
    return env;
}

// Exact-token membership over a CSV row list (OVR-10): a row matches only when
// it equals the id or starts with "<id>~" — never a bare substring, so decoy
// occurrence IDs like ev_10 cannot satisfy an ev_1 lookup.
function csvHasExactToken(csv, id) {
    if (!csv || typeof id !== "string" || id === "") return false;
    const rows = csv.split(",");
    for (let r = 0; r < rows.length; r++) {
        const row = rows[r];
        if (row === id) return true;
        if (row.indexOf(id + "~") === 0) return true;
    }
    return false;
}

// INV-0.2: DST-safe LOCAL day-boundary comparison. The device timezone IS the
// configured timezone (no TZ config exists; Gatekeeper already derives its tod
// buckets from local getHours()). JS Date local getters resolve the local day
// exactly — a 23/24/25-hour day still has one unambiguous local midnight — so
// (y, m, d) equality is DST-safe by construction (unlike fixed-second math).
function localDayBoundaryUnix(unixSec) {
    const d = new Date(unixSec * 1000);
    return new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime() / 1000;
}

function getDist(lat1, lon1, lat2, lon2) {
    const R = 6371e3; 
    const rLat1 = lat1 * Math.PI / 180; 
    const rLat2 = lat2 * Math.PI / 180;
    const dLat = (lat2 - lat1) * Math.PI / 180; 
    const dLon = (lon2 - lon1) * Math.PI / 180;
    const a = Math.sin(dLat / 2) * Math.sin(dLat / 2) + 
              Math.cos(rLat1) * Math.cos(rLat2) * 
              Math.sin(dLon / 2) * Math.sin(dLon / 2);
    return R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

function getSpeed(mode) {
    const map = { "WALK": 1.4, "TRANSIT": 8.0, "LIFT": 10.0, "DRIVE": 13.0 };
    return map[mode] || 1.4;
}

// Phase 2 hand-off: the Compiler no longer writes the live Itin_Master.json.
// It stages a complete generation candidate and delegates the commit to the
// Generation_Publisher. In Tasker the next action reads local('par1') and
// runs the publisher; in the test harness a sandbox.publish callback is
// available, so use it when present.
function publishCandidate(candidate) {
    // Phase 4 Slice B (REQ-4SESSION-2): sessions are authoritative. An active
    // session suppresses the heartbeat candidate; the legacy lock is honoured
    // only when the session store is absent/unreadable; an empty session map
    // means unlocked.
    if (actionLockActive()) {
        flash(JSON.stringify({
            timestamp: Math.floor(Date.now() / 1000),
            generationId: global('TDS_Active_Generation') || null,
            component: "Compiler",
            severity: "INFO",
            code: "ACTION_LOCKED",
            tripId: null,
            details: { reason: "active manual session suppresses heartbeat build" }
        }));
        return null;
    }
    setLocal('par1', JSON.stringify(candidate));
    if (typeof publish === 'function') {
        return publish(candidate);
    }
    return null;
}

// Phase 2 reader cutover: the Compiler assembles against the committed
// generation's master and itinerary when available, falling back to the
// legacy TDS_Master.json / Itin_Master.json while migration is in flight.
function readJson(path) {
    let raw = "";
    try { raw = readFile(path) || ""; } catch(e) {
        flash(JSON.stringify({ timestamp: Math.floor(Date.now() / 1000), generationId: global('TDS_Active_Generation') || null,
            component: "Compiler", severity: "warn", code: "FILE_READ_FAILED", tripId: null, details: { path: path, reason: String(e && e.message || e) } }));
    }
    if (!raw || raw.indexOf("%") === 0) return null;
    try { return JSON.parse(raw); } catch(e) {
        flash(JSON.stringify({ timestamp: Math.floor(Date.now() / 1000), generationId: global('TDS_Active_Generation') || null,
            component: "Compiler", severity: "warn", code: "FILE_PARSE_FAILED", tripId: null, details: { path: path, reason: String(e && e.message || e) } }));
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
            component: "Compiler", severity: "error", code: "FILE_READ_FAILED", tripId: null, details: { path: path, reason: String(e && e.message || e) } }));
        return { state: "unreadable" };
    }
    if (!raw) return { state: "missing" };
    if (raw.indexOf("%") === 0) return { state: "unreadable" };
    try { return { state: "ok", value: JSON.parse(raw) }; } catch (e) {
        flash(JSON.stringify({ timestamp: Math.floor(Date.now() / 1000), generationId: global('TDS_Active_Generation') || null,
            component: "Compiler", severity: "warn", code: "FILE_PARSE_FAILED", tripId: null, details: { path: path, reason: String(e && e.message || e) } }));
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
// Phase 4 Slice B: session-primary action lock. Shared by the Compiler and
// Dispatcher readers (standalone copies). Active sessions/manual trips are
// authoritative; only absent/unreadable sessions permit honouring an
// unexpired legacy lock; a readable empty session map means unlocked.
function actionLockActive() {
    const now = Math.floor(Date.now() / 1000);
    const sessionsRaw = readFile(DATA_ROOT + "TDS_Action_Sessions.json") || "";
    if (sessionsRaw && sessionsRaw.indexOf("%") !== 0) {
        try {
            const sessions = JSON.parse(sessionsRaw);
            if (sessions && sessions.sessions && typeof sessions.sessions === "object") {
                const keys = Object.keys(sessions.sessions);
                for (let i = 0; i < keys.length; i++) {
                    const s = sessions.sessions[keys[i]];
                    if (s && s.status === "ACTIVE" && now <= parseInt(s.expiresAt, 10)) return true;
                }
                return false; // readable session map is authoritative: unlocked
            }
        } catch (e) { /* unreadable sessions fall through to the legacy lock */ }
    }
    try {
        const lockRaw = readFile(DATA_ROOT + "TDS_Action_Lock.json") || "";
        if (lockRaw && lockRaw.indexOf("%") !== 0 && lockRaw !== "{}") {
            const lock = JSON.parse(lockRaw);
            if (now - parseInt(lock.timestamp || 0, 10) < LOCK_FRESH_SECS) return true;
        }
    } catch (e) { /* no lock: unlocked */ }
    return false;
}

try {
    // Phase 5 (REQ-5QUEUE-1): parse + validate the typed queue envelope once.
    const envelope = parseQueueEnvelope(local('block_queue'));
    if (!envelope) {
        flash(JSON.stringify({
            timestamp: Math.floor(Date.now() / 1000),
            generationId: global('TDS_Active_Generation') || null,
            component: "Compiler",
            severity: "WARN",
            code: "TYPED_QUEUE_REJECTED",
            tripId: null,
            details: { reason: "malformed_json_unsupported_schema_or_invalid_row", queueHead: String(local('block_queue')).slice(0, 120) }
        }));
    } else {
        // REQ-5QUEUE-1 / SCN-5QUEUE-1 [EVT: TYPED_QUEUE_ACCEPTED]: a valid
        // envelope is accepted and its controls are retained for the pass.
        flash(JSON.stringify({
            timestamp: Math.floor(Date.now() / 1000),
            generationId: global('TDS_Active_Generation') || null,
            component: "Compiler",
            severity: "INFO",
            code: "TYPED_QUEUE_ACCEPTED",
            tripId: null,
            details: { rows: envelope.rows.length, eof: envelope.eof, skipIdxUntil: envelope.skipIdxUntil, stepConflict: envelope.stepConflict, notifications: envelope.notifications }
        }));
        const queueRows = envelope.rows || [];
        // REQ-5CUTOVER-2: the typed row fields are authoritative — the legacy
        // block_step17-21 split locals are retired and never read here.
        // [EVT: TYPED_QUEUE_CUTOVER_COMPLETED] is emitted once per pass below.
        let compiledRows = 0;
        for (let qi = 0; qi < queueRows.length; qi++) {
            compileTypedRow(queueRows[qi]);
            compiledRows++;
        }
        if (queueRows.length === 0 && envelope.eof && envelope.stepConflict === null) retirePreviousPassLegs();
        flash(JSON.stringify({
            timestamp: Math.floor(Date.now() / 1000),
            generationId: global('TDS_Active_Generation') || null,
            component: "Compiler",
            severity: "INFO",
            code: "TYPED_QUEUE_CUTOVER_COMPLETED",
            tripId: null,
            details: { compiledRows: compiledRows, legacyStepsRetired: true }
        }));
    }
} catch(e) { flash(JSON.stringify({ timestamp: Math.floor(Date.now() / 1000), generationId: global('TDS_Active_Generation') || null,
        component: "Compiler", severity: "error", code: "COMPILER_CRASH", tripId: null, details: { message: String(e && e.message || e) } })); }

// Identity of the running planning pass. The planning task stages it once per
// pass, so legs of an earlier pass are never extended or published again.
function currentPassId() {
    const raw = String(local('tds_pass_id') || "").trim();
    return (raw === "" || raw.indexOf("%") === 0) ? null : raw;
}
// The time of an #open:HH:MM or #close:HH:MM tag on the day of the event, or null.
function hourTagUnix(desc, tag, dayUnix) {
    const m = new RegExp("#" + tag + ":(\\d{1,2}):?(\\d{2})", "i").exec(desc || "");
    if (!m) return null;
    const d = new Date(dayUnix * 1000);
    d.setHours(parseInt(m[1], 10), parseInt(m[2], 10), 0, 0);
    return Math.floor(d.getTime() / 1000);
}

// Without a pass id (a caller that does not stage one) every leg is kept.
function keepCurrentPass(legs, passId) {
    return passId === null ? legs : legs.filter(leg => leg && leg.passId === passId);
}
// End of a pass: drop the legs that only an earlier pass planned, so an event
// that left the calendar also leaves the itinerary.
function retirePreviousPassLegs() {
    const passId = currentPassId();
    if (passId === null) return;
    const itinerary = readActiveGeneration("itinerary");
    const masterArr = readActiveGeneration("master");
    if (itinerary === null || masterArr === null) {
        flash(JSON.stringify({ timestamp: Math.floor(Date.now() / 1000), generationId: global('TDS_Active_Generation') || null,
            component: "Compiler", severity: "error", code: "ITINERARY_READ_UNKNOWN", tripId: null, details: { source: itinerary === null ? "itinerary" : "master" } }));
        return;
    }
    const kept = keepCurrentPass(itinerary, passId);
    if (kept.length === itinerary.length) return;
    flash(JSON.stringify({ timestamp: Math.floor(Date.now() / 1000), generationId: global('TDS_Active_Generation') || null,
        component: "Compiler", severity: "INFO", code: "PREVIOUS_PASS_LEGS_RETIRED", tripId: null, details: { passId: passId, retired: itinerary.length - kept.length, kept: kept.length } }));
    publishCandidate({ events: masterArr, master: masterArr, itinerary: kept });
}

// Phase 5: compile one typed row. Replaces the per-leg block_step1-21 local
// reads with explicit TypedRow fields.
function compileTypedRow(row) {
    const mode        = (row.mode || "WALK").toUpperCase().trim(); 
    const apiType     = (row.apiTimeType || "DEPART").trim(); 
    const dest        = (row.coords || "0,0").trim();
    const passId      = currentPassId();
    const vTime       = parseInt(local('virtual_time'), 10) || Math.floor(Date.now() / 1000); 
    const evId        = (row.evId || "").trim(); 
    const apiUnix     = row.apiTimeUnix || vTime; 
    const actionType  = (row.rowType || "").trim(); 
    const destName    = (row.title || "Destination").trim();
    const targetDesc  = decodeURIComponent(row.safeDesc || "");
    const pendingStopsRaw = (Array.isArray(row.adHoc) ? row.adHoc.join(",") : "").trim();
    const isAttachedDropin = (row.dropinStatusFlag === "attached_dropin");

    let duration = parseInt(local('api_duration_secs'), 10);
    let distMiles = parseFloat(local('api_distance_miles')) || 0;

    // INV-0.7: metric fallback tiers — validated API metrics, then positive
    // typed Sandbox metrics (row.routeDurationSecs / row.routeDistanceMiles),
    // then a local haversine estimate for ACTIVE_TRAVEL only, else the leg
    // stays zero and is rejected as zero-duration. Every fallback logs
    // EVT-DEPARTURE_POLICY_FALLBACK_USED with {from,to,durationSecs,distanceMiles}.
    if (isNaN(duration) || duration <= 0 || isNaN(distMiles) || distMiles <= 0) {
        const sbDuration = (typeof row.routeDurationSecs === "number" && row.routeDurationSecs > 0) ? row.routeDurationSecs : NaN;
        const sbDistance = (typeof row.routeDistanceMiles === "number" && row.routeDistanceMiles > 0) ? row.routeDistanceMiles : NaN;
        if (!isNaN(sbDuration) && !isNaN(sbDistance)) {
            duration = sbDuration;
            distMiles = sbDistance;
            setLocal('api_duration_secs', duration.toString());
            setLocal('api_distance_miles', distMiles.toString());
            flash(JSON.stringify({
                timestamp: Math.floor(Date.now() / 1000),
                generationId: global('TDS_Active_Generation') || null,
                component: "Compiler",
                severity: "INFO",
                code: "DEPARTURE_POLICY_FALLBACK_USED",
                tripId: evId || null,
                details: { from: "API", to: "SANDBOX", durationSecs: duration, distanceMiles: distMiles }
            }));
        } else if (apiType === "ACTIVE_TRAVEL") {
            const orig = (global('User_Loc') || "0,0").trim(); 
            const oP = orig.split(","); 
            const dP = dest.split(",");

            const distM = getDist(
                parseFloat(oP[0]), 
                parseFloat(oP[1]), 
                parseFloat(dP[0]), 
                parseFloat(dP[1])
            );

            duration = Math.round(distM / getSpeed(mode));
            // Preserve positivity: one-decimal rounding turns a short but real
            // distance (e.g. 10 m) into 0.0, producing an incomplete metric
            // pair. Three decimals keeps short local estimates positive.
            distMiles = parseFloat((distM * METERS_TO_MILES).toFixed(MILES_DECIMAL_PLACES));

            setLocal('api_duration_secs', duration.toString());
            setLocal('api_distance_miles', distMiles.toString());
            flash(JSON.stringify({
                timestamp: Math.floor(Date.now() / 1000),
                generationId: global('TDS_Active_Generation') || null,
                component: "Compiler",
                severity: "INFO",
                code: "DEPARTURE_POLICY_FALLBACK_USED",
                tripId: evId || null,
                details: { from: "SANDBOX", to: "LOCAL_ESTIMATE", durationSecs: duration, distanceMiles: distMiles }
            }));
        } else {
            // Partial API metrics (one side valid, the other not) with no
            // later tier: the pair is incomplete, so the leg is rejected as
            // zero-duration rather than publishing with a partial metric
            // (INV-0.7 complete-metric contract).
            duration = 0;
            distMiles = 0;
        }
    }

    let stopPadSecs = 0;
    let stopUiStr = "";

    if (pendingStopsRaw) {
        let pArr = pendingStopsRaw.split(",");
        for (let s = 0; s < pArr.length; s++) {
            if (!pArr[s]) continue;
            stopPadSecs += (parseInt(pArr[s], 10) * SECONDS_PER_MIN);
            stopUiStr += (stopUiStr ? ", " : "") + pArr[s] + "m";
        }

        // stopPadSecs enters the next-leg gap at lines 241/308; durationSecs is route-only.
    }

    const nowSec = Math.floor(Date.now() / 1000);

    const masterArr = readActiveGeneration("master");

    // P1-2: a total generation-read failure is UNKNOWN, never an empty day.
    // Withholding the publish candidate keeps a transient read failure from
    // publishing a truncated one-leg itinerary (no silent state inference).
    if (masterArr === null) {
        flash(JSON.stringify({
            timestamp: Math.floor(Date.now() / 1000),
            generationId: global('TDS_Active_Generation') || null,
            component: "Compiler",
            severity: "error",
            code: "ITINERARY_READ_UNKNOWN",
            tripId: evId || null,
            details: { source: "master" }
        }));
        return;
    }
    let mEv = masterArr.find(e => (e.id || "DEFAULT") === evId);
    let evStartSecs = mEv ? parseInt(mEv.start, 10) : (row.departTime || nowSec);
    let dropinDur = mEv ? (parseInt(mEv.duration, 10) || DEFAULT_DROPIN_DURATION_SECS) : 0;

    let isDepartEventLateCheck = /(#leave|#depart)\b/i.test((destName || "") + " " + targetDesc);

    let currentLeg = {
        targetEventId: evId,
        targetTitle: destName,
        targetDesc: targetDesc,
        targetCoords: dest,
        mode: mode,
        durationSecs: duration,
        distanceMiles: distMiles,
        pitstopState: row.pitstopState || "false",
        evStartSecs: evStartSecs,
        isDepart: isDepartEventLateCheck,
        transitStepsRaw: local('api_transit_steps') || "", 
        pendingStopsRaw: pendingStopsRaw,
        isAttachedDropin: isAttachedDropin,
        dropinDur: dropinDur, 
        stopPadSecs: stopPadSecs,
        stopUiStr: stopUiStr,
        apiType: apiType,
        actionType: actionType,
        apiUnix: apiUnix,
        planningDay: row.planningDay || null,
        originSource: row.originSource || null,
        passId: passId === null ? undefined : passId,
        carParked: row.carParked === true ? true : undefined,
        samePlace: !!row.coords && row.coords === local('virtual_loc')
    };

    let pendingCompilerRaw = readFile(DATA_ROOT + "Pending_Compiler.json") || "[]";
    if (pendingCompilerRaw.indexOf("%") === 0) pendingCompilerRaw = "[]";

    let pendingChain = []; 
    try { 
        pendingChain = JSON.parse(pendingCompilerRaw); 
    } catch(e) {
        flash(JSON.stringify({ timestamp: Math.floor(Date.now() / 1000), generationId: global('TDS_Active_Generation') || null,
            component: "Compiler", severity: "warn", code: "PENDING_CHAIN_READ_FAILED", tripId: null, details: { reason: String(e && e.message || e) } }));
    }

    // A chain that an aborted pass left behind must not lead this pass.
    pendingChain = keepCurrentPass(Array.isArray(pendingChain) ? pendingChain : [], passId);

    // INV-0.1: assign the explicit departure policy before storing the leg.
    // The typed row carries the departurePolicy from the Sandbox (Phase 5 cutover —
    // the legacy block_step19 local is retired). An attached drop-in is JIT only
    // when the chain starts at the base (spec §0.1).
    const rawPolicy = (row.departurePolicy || "ASAP").toString().toUpperCase().trim();
    currentLeg.departurePolicy = rawPolicy || "ASAP";
    if (isAttachedDropin) {
        currentLeg.openUnix = hourTagUnix(targetDesc, "open", evStartSecs);
        currentLeg.closeUnix = hourTagUnix(targetDesc, "close", evStartSecs);
    }

    if (actionType === "EVENT" && isAttachedDropin) {
        pendingChain.push(currentLeg);
        writeFile(DATA_ROOT + "Pending_Compiler.json", JSON.stringify(pendingChain), false);

        setLocal('cal_title_out', "HOLD");

        // V24.17 update:
        // Use dummy values to stop Tasker Variable Split crashes on empty arrays.
        setLocal('cal_start_out', "IGNORE");
        setLocal('cal_end_out', "IGNORE");
    } 
    else {
        pendingChain.push(currentLeg);
        writeFile(DATA_ROOT + "Pending_Compiler.json", "[]", false); 

    let itinerary = readActiveGeneration("itinerary");

        let hardFloor = nowSec; 
        // True for an event inside a longer stay (a lunch during the office
        // day): the stay does not hold the departure until its deadline.
        let leavesDuringStay = false;

        // P1-2: UNKNOWN itinerary read -> withhold the publish candidate entirely.
        if (itinerary === null) {
            flash(JSON.stringify({
                timestamp: Math.floor(Date.now() / 1000),
                generationId: global('TDS_Active_Generation') || null,
                component: "Compiler",
                severity: "error",
                code: "ITINERARY_READ_UNKNOWN",
                tripId: evId || null,
                details: { source: "itinerary" }
            }));
            return;
        }
        itinerary = keepCurrentPass(itinerary, passId);
        if (itinerary.length > 0) {
            let prevLeg = itinerary[itinerary.length - 1];
            let prevArr = parseInt(prevLeg.arriveUnix, 10);

            hardFloor = prevArr + MIN_DWELL_SECS; 

            let pId = prevLeg.targetEventId;
            let pEv = masterArr.find(e => (e.id || "DEFAULT") === pId);

            if (pEv) {
                let isPrevDropin = /(#dropin)/i.test((pEv.title || "") + " " + (pEv.desc || "")) || pEv.isDropin;

                if (isPrevDropin) {
                    let pDropinDur = parseInt(pEv.duration, 10) || DEFAULT_DROPIN_DURATION_SECS;
                    let adHocSecs = 0; 
                    let stopRegex = /#stop:(\d+)/gi; 
                    let adHocMatch;

                    while ((adHocMatch = stopRegex.exec(pEv.desc || "")) !== null) {
                        adHocSecs += (parseInt(adHocMatch[1], 10) * SECONDS_PER_MIN);
                    }

                    hardFloor = prevArr + pDropinDur + adHocSecs;
                } else {
                    let prevEnd = parseInt(pEv.end, 10);

                    if (pId.slice(-ARRIVAL_EVENT_ID_SUFFIX.length) === ARRIVAL_EVENT_ID_SUFFIX && pEv.deadline) {
                        const nextStart = pendingChain[pendingChain.length - 1].evStartSecs;
                        leavesDuringStay = nextStart > prevEnd && nextStart < parseInt(pEv.deadline, 10);
                        if (!leavesDuringStay) prevEnd = parseInt(pEv.deadline, 10);
                    }

                    let depM = (pEv.desc || "").match(/(?:#dep:|#leave:)(\d+)/i);
                    let defDepMins = parseInt(global('Departure_Buffer_Mins'), 10) || DEFAULT_BUFFER_MINS;
                    let isPDep = /(#leave|#depart)\b/i.test((pEv.title || "") + " " + (pEv.desc || ""));

                    hardFloor = prevEnd + (isPDep ? 0 : (depM ? parseInt(depM[1], 10) : defDepMins) * SECONDS_PER_MIN);
                }
            } else if (prevLeg.pitstopState === "forced" || prevLeg.pitstopState === "handled") {
                hardFloor = prevArr + PITSTOP_MIN_DWELL_SECS; 
            } else if (prevLeg.mode === "EOD_RETURN" || prevLeg.pitstopState === "end_of_day") {
                hardFloor = prevArr;
            }
        }
        
        // The end of a stay has no travel leg. When a return follows it, with no
        // leg before it or only a stop at the stay itself, the planner's
        // departure time is the only record of that end.
        const returnLeg = pendingChain[pendingChain.length - 1];
        const lastKept = itinerary[itinerary.length - 1];
        if ((returnLeg.pitstopState === "end_of_day" || returnLeg.actionType === "PITSTOP") && returnLeg.apiType === "DEPART"
            && (!lastKept || lastKept.pitstopState === "forced" || lastKept.pitstopState === "handled")) {
            hardFloor = Math.max(hardFloor, parseInt(returnLeg.apiUnix, 10) || 0);
        }
        // The same end counts when the way back starts with a walk to the car or a drive to its parking place.
        if (!lastKept && pendingChain.length === 1 && returnLeg.departurePolicy === "ASAP" && (returnLeg.actionType === "RECOVERY" || returnLeg.actionType === PARKING_ROW_TYPE) && returnLeg.apiType === "DEPART"
            && (parseInt(returnLeg.apiUnix, 10) || 0) - nowSec > PLANNED_WAIT_SECS) {
            hardFloor = Math.max(hardFloor, parseInt(returnLeg.apiUnix, 10));
        }

        // The same applies to a first leg on a later day than the leg before it, for
        // example a drive from a stay that ends then, or a drop-in before work.
        // "Leave at once" means at the planned time on that day.
        const firstLeg = pendingChain[0];
        const firstLegUnix = parseInt(firstLeg.apiUnix, 10) || 0;
        const earliestLeave = Math.max(nowSec, hardFloor);
        if (firstLeg.departurePolicy === "ASAP" && firstLeg.apiType === "DEPART"
            && firstLegUnix - earliestLeave > (lastKept ? OVERNIGHT_GAP_SECS : 0) && new Date(firstLegUnix * 1000).toDateString() !== new Date(earliestLeave * 1000).toDateString()) {
            hardFloor = firstLegUnix;
        }

        hardFloor = Math.max(nowSec, hardFloor);

        let activeHold = parseInt(global('TDS_Hold_Until'), 10) || HOLD_UNTIL_UNSET_SECS;
        if (itinerary.length === 0 && activeHold > nowSec) {
            hardFloor = Math.max(hardFloor, activeHold);
        }

        let cLen = pendingChain.length;
        let tailLeg = pendingChain[cLen - 1];

        let arrMatch = tailLeg.targetDesc.match(/#arr:(\d+)/i);
        let defArrMins = parseInt(global('Arrival_Buffer_Mins'), 10) || DEFAULT_BUFFER_MINS;
        let targetBufferSecs = (tailLeg.isDepart || tailLeg.actionType === PARKING_ROW_TYPE) ? 0 : (arrMatch ? parseInt(arrMatch[1], 10) : defArrMins) * SECONDS_PER_MIN;
        
        if (tailLeg.apiType === "DEPART") {
            tailLeg.depTarget = tailLeg.isDepart 
                ? tailLeg.evStartSecs 
                : (tailLeg.evStartSecs - targetBufferSecs - tailLeg.durationSecs);
        } else {
            tailLeg.depTarget = Math.max(
                vTime, 
                (tailLeg.apiType === "ARRIVE" ? tailLeg.apiUnix - tailLeg.durationSecs : tailLeg.apiUnix)
            );
        }

        for (let i = cLen - 2; i >= 0; i--) {
            let leg = pendingChain[i]; 
            let nextLeg = pendingChain[i + 1];

            let arrTarget = nextLeg.depTarget - leg.dropinDur - leg.stopPadSecs;
            if (leg.closeUnix) arrTarget = Math.min(arrTarget, leg.closeUnix - leg.dropinDur);
            leg.depTarget = arrTarget - leg.durationSecs;
        }

        let headLeg = pendingChain[0];

        const chainForcesASAP = pendingChain.some(leg => leg.departurePolicy === "ASAP" || leg.actionType === "EOD_RETURN" || leg.mode === "EOD_RETURN");
        const leaveASAP = (headLeg.departurePolicy === "ASAP") || chainForcesASAP;

        let actualHeadDeparture;
        if (headLeg.isAttachedDropin && headLeg.departurePolicy === "JIT") {
            // Drop-ins on the way from the base: leave in time for the event after them,
            // with the real routes. The planner's time comes from estimates.
            const isBeforeEvent = tailLeg.actionType === "EVENT" && !tailLeg.isAttachedDropin
                && new Date(tailLeg.evStartSecs * 1000).toDateString() === new Date(firstLegUnix * 1000).toDateString();
            const opens = headLeg.openUnix ? headLeg.openUnix - headLeg.durationSecs : 0;
            actualHeadDeparture = Math.max(hardFloor, opens, isBeforeEvent ? headLeg.depTarget : firstLegUnix);
        } else if (!leavesDuringStay && (leaveASAP || headLeg.apiType === "ACTIVE_TRAVEL")) {
            actualHeadDeparture = hardFloor;
        } else {
            actualHeadDeparture = Math.max(hardFloor, headLeg.depTarget);
        }

        let currentUnix = actualHeadDeparture;
        let outTitles = []; 
        let outStarts = []; 
        let outEnds = [];

        let ovrRaw = readFile(DATA_ROOT + "TDS_Overrides.json") || "{}";
        let OVR = {}; 
        try { 
            OVR = JSON.parse(ovrRaw); 
        } catch(e) {
            flash(JSON.stringify({ timestamp: Math.floor(Date.now() / 1000), generationId: global('TDS_Active_Generation') || null,
                component: "Compiler", severity: "warn", code: "OVERRIDES_READ_FAILED", tripId: null, details: { reason: String(e && e.message || e) } }));
        }

        // Phase 6 (REQ-6STATE-1/4): Depart_Memory is trip-state-only. The
        // reducer records observed departures (OBSERVE_DEPARTURE) in
        // state.trips[tripId].departures[]; the Compiler reads that state for
        // the cross-day departChanged/departDiffMins signal. The legacy
        // TDS_Depart_Memory global is no longer read or written here — a
        // fresh planning pass honours committed state (REQ-6STATE-4).
        let stateTrips = null;
        try {
            const stRaw = readFile(DATA_ROOT + "TDS_Trip_State.json") || "";
            if (!stRaw) {
                flash(JSON.stringify({ timestamp: Math.floor(Date.now() / 1000), generationId: global('TDS_Active_Generation') || null,
                    component: "Compiler", severity: "warn", code: "TRIP_STATE_READ_FAILED", tripId: null, details: { path: DATA_ROOT + "TDS_Trip_State.json", reason: "empty" } }));
            } else if (stRaw.indexOf("%") === 0) {
                flash(JSON.stringify({ timestamp: Math.floor(Date.now() / 1000), generationId: global('TDS_Active_Generation') || null,
                    component: "Compiler", severity: "warn", code: "TRIP_STATE_READ_FAILED", tripId: null, details: { path: DATA_ROOT + "TDS_Trip_State.json", reason: "unexpanded" } }));
            }
            if (stRaw) {
                const parsedState = JSON.parse(stRaw);
                stateTrips = parsedState.trips || null;
            }
        } catch (e) {
            // A failed state read silently degrades the cross-day departChanged
            // signal — make it observable (TRIP_STATE_READ_FAILED precedent).
            flash(JSON.stringify({ timestamp: Math.floor(Date.now() / 1000), generationId: global('TDS_Active_Generation') || null,
                component: "Compiler", severity: "warn", code: "TRIP_STATE_READ_FAILED", tripId: null, details: { reason: String(e && e.message || e) } }));
            stateTrips = null;
        }

        for (let i = 0; i < cLen; i++) {
            let leg = pendingChain[i];

            leg.actualDeparture = currentUnix;
            leg.actualArrival = leg.actualDeparture + leg.durationSecs;
            
            let delta = leg.evStartSecs - (leg.isDepart ? leg.actualDeparture : leg.actualArrival);
            
            if (delta >= 0) {
                leg.actualBuffer = Math.floor(delta / SECONDS_PER_MIN);

                if (leg.isDepart || leg.actionType === PARKING_ROW_TYPE) {
                    leg.actualBuffer = BUFFER_UNSET_SENTINEL; 
                }
            } else if (leg.actionType === PARKING_ROW_TYPE) {
                leg.actualBuffer = BUFFER_UNSET_SENTINEL; // the leg from there to the event shows the lateness
            } else {
                leg.actualLate = Math.ceil(Math.abs(delta) / SECONDS_PER_MIN);
                leg.actualBuffer = 0;
            }

            if (i === cLen - 1) {
                let oldD = null;

                // REQ-6STATE-4: the prior actual departure for this event
                // comes from state.trips[].departures[] (OBSERVE_DEPARTURE
                // records) — the most recent observation is the cross-day
                // comparison baseline, never a same-day reconstruction.
                const stTrip = stateTrips ? stateTrips[leg.targetEventId] : null;
                const depArr = (stTrip && stTrip.departures) || [];
                if (depArr.length > 0) {
                    const lastDep = depArr[depArr.length - 1];
                    oldD = (typeof lastDep.at === "number") ? lastDep.at : parseInt(lastDep.at, 10);
                }
                
                let departChanged = "false"; 
                let departDiffMins = 0;
                let apiConflictStr = "";
                let liveLateMins = (typeof row.engineLateMins === "number") ? row.engineLateMins : 0;
                let timeGapFromNow = leg.apiUnix - nowSec; 
                
                if (timeGapFromNow <= RELEVANCE_WINDOW_SECS) {
                    if (oldD !== null && !isNaN(oldD) && oldD !== leg.actualDeparture) {
                        let diffDays = Math.round(
                            (localDayBoundaryUnix(leg.apiUnix) - localDayBoundaryUnix(nowSec)) / SECONDS_PER_DAY
                        );

                        if (
                            diffDays === 1 &&
                            leg.actionType !== "EOD_RETURN" &&
                            leg.actionType !== "EOD"
                        ) {
                            departChanged = "true"; 
                            departDiffMins = Math.round((leg.actualDeparture - oldD) / SECONDS_PER_MIN); 
                        }
                    }

                    let ignored = OVR['Ignored_Lateness'] || "";
                    // OVR-10: lateness-ignore membership consults the schema-v2
                    // eventOverrides map by exact key first, then falls back to
                    // exact-token CSV rows — never substring matching.
                    const ovrEntry = (OVR && OVR.eventOverrides) ? OVR.eventOverrides[leg.targetEventId] : null;
                    const ignoredByMap = !!(ovrEntry && ovrEntry.ignoreLateness === true);

                    if (
                        liveLateMins > 0 &&
                        !ignoredByMap &&
                        !csvHasExactToken(ignored, leg.targetEventId) &&
                        leg.actionType === "EVENT" &&
                        leg.apiType !== "ACTIVE_TRAVEL"
                    ) {
                        apiConflictStr = "AUTO_REPLAN|" + leg.targetEventId;
                    }
                }

            setLocal('depart_changed', departChanged); 
            setLocal('depart_diff_mins', departDiffMins.toString());
            setLocal('api_conflict', apiConflictStr); 
            setLocal('live_late_mins', liveLateMins.toString());
        }

        if (TRAVEL_API_TYPES[leg.apiType] && (leg.durationSecs <= 0 || !(leg.distanceMiles > 0))) {
            const withheldSeconds = (leg.dropinDur || 0) + leg.stopPadSecs;
            flash(JSON.stringify({
                timestamp: nowSec,
                generationId: global('TDS_Active_Generation') || null,
                component: "Compiler",
                // The end of a stay is at the place of its start: no travel is correct there.
                severity: leg.samePlace ? "info" : "warn",
                code: leg.samePlace ? "SAME_PLACE_LEG_SKIPPED" : "ZERO_DURATION_LEG_REJECTED",
                tripId: leg.targetEventId || null,
                details: { apiType: leg.apiType, durationSecs: leg.durationSecs, distanceMiles: leg.distanceMiles, targetTitle: leg.targetTitle, withheldSeconds: withheldSeconds }
            }));
            continue;
        }
        currentUnix = Math.max(leg.actualArrival, leg.openUnix || 0) + (leg.dropinDur || 0) + leg.stopPadSecs;

        // Phase 6 (REQ-6STATE-1): departure records are trip-state-only.
        // OBSERVE_DEPARTURE (staged by the Sandbox base-leave caller) is the
        // sole writer of state.trips[].departures[]; the Compiler no longer
        // maintains a legacy depart-memory global. A rejected leg never
        // reaches state, so nothing is leaked here.

        if (leg.apiType === "ACTIVE_TRAVEL" || leg.durationSecs <= 0) {
                outTitles.push("SKIP_CALENDAR");

                // V24.17 update:
                // Use dummy values rather than blanks to protect Tasker Variable Split.
                outStarts.push("IGNORE");
                outEnds.push("IGNORE");
            } else {
                let modeEmoji = "🚗"; 

                if (leg.mode === "WALK") {
                    modeEmoji = "🚶";
                } else if (leg.mode === "TRANSIT") {
                    modeEmoji = "🚆";
                } else if (leg.mode === "LIFT") {
                    modeEmoji = "🚕";
                }

                let finalTitle = leg.isAttachedDropin 
                    ? ("🔄 Drop-in: " + leg.targetTitle) 
                    : (modeEmoji + " to " + leg.targetTitle);

                if (leg.stopPadSecs > 0) {
                    finalTitle += " (+" + leg.stopUiStr + " stop" + 
                        (leg.pendingStopsRaw.indexOf(",") !== -1 ? "s" : "") + ")";
                }

                outTitles.push(finalTitle);
                outStarts.push(String(leg.actualDeparture * 1000));
                outEnds.push(String(leg.actualArrival * 1000));
            }

            itinerary.push({
                targetEventId: leg.targetEventId,
                targetTitle: leg.targetTitle,
                targetDesc: leg.targetDesc,
                targetCoords: leg.targetCoords,
                mode: leg.mode,
                departurePolicy: leg.departurePolicy,
                planningDay: leg.planningDay,
                originSource: leg.originSource,
                passId: leg.passId,
                carParked: leg.carParked,
                departUnix: leg.actualDeparture,
                arriveUnix: leg.actualArrival,
                durationSecs: leg.durationSecs,
                distanceMiles: leg.distanceMiles,
                pitstopState: leg.pitstopState, 
                latenessMins: leg.actualLate || 0,
                bufferMins: leg.actualBuffer,
                transitStepsRaw: leg.transitStepsRaw,
                holdUntilUnix: activeHold,
                pendingStopsRaw: leg.pendingStopsRaw 
            });
        }
        
        publishCandidate({ events: masterArr, master: masterArr, itinerary: itinerary });

        setLocal('cal_title_out', outTitles.join("|"));
        setLocal('cal_start_out', outStarts.join("|"));
        setLocal('cal_end_out', outEnds.join("|"));
    }
}