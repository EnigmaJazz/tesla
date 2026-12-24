// TESLA_CONFIG.json (gitignored) overrides device setup; see TESLA_CONFIG.example.json.
// The anchor path Tasker/Tesla/ is the Tasker install root.
var TESLA_CFG = {};
try { TESLA_CFG = JSON.parse(readFile("Tasker/Tesla/TESLA_CONFIG.json") || "{}"); } catch (e) { TESLA_CFG = {}; }
var DATA_ROOT = (TESLA_CFG && typeof TESLA_CFG.dataRoot === "string" && TESLA_CFG.dataRoot) || "Tasker/Tesla/Data/";
// Normalize: a dataRoot without a trailing slash would silently concatenate into
// invalid paths (R4-WARNING on the extraction refactor).
if (DATA_ROOT.charAt(DATA_ROOT.length - 1) !== "/") { DATA_ROOT += "/"; }

// ==========================================
// TDS ACTION: DEPART NOW (v3.0)
// Command adapter — stages a typed DEPART_NOW envelope for
// TDS_State_Command (REQ-4ADAPTER-3). The reducer applies the lifecycle
// change to only the selected trip. This script does NOT write
// Itin_Master.json, TDS_Master.json, or any state file (RULE-8A/8B,
// SCRIPT-15) and never stages a full publish candidate.
// ==========================================

var DEPART_NOW_HORIZON_SECS = 86400; // matches the Dispatcher selection horizon

try {
    let PHASE2_MANIFEST_PATH = DATA_ROOT + "TDS_Run_Manifest.json";
    let nowSec = Math.floor(Date.now() / 1000);

    function readJson(path) {
        let raw = readFile(path) || "";
        if (!raw) return null;
        try { return JSON.parse(raw); } catch (e) { return null; }
    }

    let m = readJson(PHASE2_MANIFEST_PATH);
    let itinerary = (m && m.state === "committed" && m.itineraryPath) ? (readJson(m.itineraryPath) || []) : [];

    // The first leg can already be complete between arrival and the next
    // planning pass, so take the first leg that is still open.
    let st = readJson(DATA_ROOT + "TDS_Trip_State.json") || {};
    let trips = st.trips || {};
    let doneStops = st.completedStops || {};
    let doneDropins = st.completedDropins || {};
    let isOpen = function (l) {
        if (!l) return false;
        let ev = l.targetEventId || "";
        let tr = trips[l.tripId || ev];
        if (tr && (typeof tr.observedArrivalUnix === "number" || tr.lifecycleState === "COMPLETED")) return false;
        if (doneStops.hasOwnProperty(ev) || doneDropins.hasOwnProperty(ev)) return false;
        return (parseInt(l.departUnix, 10) || 0) - nowSec <= DEPART_NOW_HORIZON_SECS;
    };
    let leg = itinerary.filter(isOpen)[0];

    if (!leg) {
        flash("Depart Now: there is no trip to start.");
    } else {
        let tripId = leg.tripId || leg.targetEventId || "";
        let genId = global('TDS_Active_Generation') || (m && m.activeGeneration) || null;

        // FU1 (REQ-6FU-4, SCN-6FU-8): the halt release and the primary
        // DEPART_NOW are staged as ONE REDUCER_BATCH envelope with DEPART_NOW
        // LAST inside the batch. The serial Tasker model delivers only the
        // final par1/par2, so the batch carries both observations to the
        // router; the primary-last contract is preserved semantically (the
        // primary is the last sub-command the reducer applies) and the halt
        // observation is no longer sacrificed. project() owns the global
        // (REQ-6STATE-2/3).
        setLocal('par1', 'REDUCER_BATCH');
        setLocal('par2', JSON.stringify({
            generationId: genId,
            commands: [
                { command: 'OBSERVE_LATENESS_HALT', payload: { generationId: genId, halt: false, at: nowSec } },
                { command: 'DEPART_NOW', payload: {
                    generationId: genId, tripId: tripId, at: nowSec,
                    // The planner does not record planned trips in the trip
                    // state, so the command carries the planned leg.
                    planningDay: leg.planningDay || null,
                    departUnix: parseInt(leg.departUnix, 10) || 0,
                    arriveUnix: parseInt(leg.arriveUnix, 10) || 0,
                    durationSecs: parseInt(leg.durationSecs, 10) || 0,
                    targetTitle: leg.targetTitle || "", targetCoords: leg.targetCoords || "", mode: leg.mode || ""
                } }
            ]
        }));

        flash("Departing now for " + (leg.targetTitle || "destination") + ".");
    }
} catch(e) {
    flash("Depart Now Fault: " + e.message);
}
