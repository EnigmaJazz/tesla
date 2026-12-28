// TESLA_CONFIG.json (gitignored) overrides device setup; see TESLA_CONFIG.example.json.
// The anchor path Tasker/Tesla/ is the Tasker install root.
var TESLA_CFG = {};
try { TESLA_CFG = JSON.parse(readFile("Tasker/Tesla/TESLA_CONFIG.json") || "{}"); } catch (e) { TESLA_CFG = {}; }
var DATA_ROOT = (TESLA_CFG && typeof TESLA_CFG.dataRoot === "string" && TESLA_CFG.dataRoot) || "Tasker/Tesla/Data/";
if (DATA_ROOT.charAt(DATA_ROOT.length - 1) !== "/") { DATA_ROOT += "/"; }

// ==========================================
// LOG EXPORT
// Writes a copy of the sync log that can leave the phone. Only the values named
// here are copied. A new log field stays private until it is added to a list.
// Never add: coordinates, places, titles, calendar names, event ids (they hold the
// start time), dates, times of trips, route lengths, or whether the user is at home.
// ==========================================

const LOG_EXPORT_FILE = "Tasker/Tesla/Share/Sync_Log.txt"; // the only folder that is shared
const LOG_EXPORT_NUMBERS = ["index", "count", "totalSeen", "applied", "rejected", "skipped", "rows", "skipIdxUntil", "compiledRows",
    "syncIntervalMins", "withheldSeconds", "skipIdx", "oldItinLength", "retired", "kept", "waypointCount", "eof",
    // The weekly battery report: rates and totals, not single trips.
    "drives", "drivePctPer100", "presentPctPer100", "sentryOnDays", "sentryOnPctPerDay", "sentryOnReadsPerDay",
    "sentryOffDays", "sentryOffPctPerDay", "sentryOffReadsPerDay"];
const LOG_EXPORT_NAMES = ["command", "apiType", "mode", "rowType", "departurePolicy"]; // fixed names in capitals
const LOG_EXPORT_TEXTS = ["reason", "message"]; // written by the scripts or the JavaScript engine
const LOG_EXPORT_MS_FLOOR = 100000000000; // a larger timestamp is in milliseconds

function logExportSeconds(entry) {
    const t = Number(entry.timestamp);
    if (!isFinite(t) || t <= 0) return null;
    return Math.floor(t > LOG_EXPORT_MS_FLOOR ? t / 1000 : t);
}

// An error text can quote the data that caused it. Keep the words before the first
// quote, digit or other sign.
function logExportWords(value) {
    const m = /^[A-Za-z_ ;.()-]{1,80}/.exec(String(value));
    return m ? m[0].trim() : "";
}

function logExportName(value, pattern) {
    return pattern.test(String(value)) ? String(value) : "?";
}

function logExportLines(raw) {
    const lines = [];
    const trips = {};
    let tripCount = 0;
    let start = null;
    raw.split("\n").forEach(function (text) {
        if (!text) return;
        let entry = null;
        try { entry = JSON.parse(text); } catch (e) { entry = null; }
        if (!entry || typeof entry !== "object") { entry = { code: "UNREADABLE_LINE" }; }
        const at = logExportSeconds(entry);
        if (start === null) start = at;
        const out = { sec: at === null || start === null ? null : at - start,
            component: logExportName(entry.component, /^[A-Za-z_ ]{1,40}$/), severity: logExportName(entry.severity, /^[A-Za-z]{1,10}$/),
            code: logExportName(entry.code, /^[A-Z0-9_]{1,60}$/) };
        if (typeof entry.tripId === "string" && entry.tripId) {
            // A number for this log only, so that lines about one trip stay together.
            const key = "id " + entry.tripId;
            if (!trips[key]) { tripCount++; trips[key] = "trip" + tripCount; }
            out.trip = trips[key];
        }
        const details = entry.details && typeof entry.details === "object" ? entry.details : {};
        LOG_EXPORT_NUMBERS.forEach(function (k) { if (typeof details[k] === "number" || typeof details[k] === "boolean") out[k] = details[k]; });
        LOG_EXPORT_NAMES.forEach(function (k) { if (/^[A-Z_]{1,40}$/.test(String(details[k]))) out[k] = details[k]; });
        LOG_EXPORT_TEXTS.forEach(function (k) { if (typeof details[k] === "string") out[k] = logExportWords(details[k]); });
        lines.push(out);
    });
    return lines;
}

try {
    const raw = readFile(DATA_ROOT + "TDS_Log.txt") || "";
    if (raw) writeFile(LOG_EXPORT_FILE, logExportLines(raw).map(function (l) { return JSON.stringify(l); }).join("\n") + "\n", false);
} catch (e) {
    flash(JSON.stringify({ timestamp: Math.floor(Date.now() / 1000), generationId: global('TDS_Active_Generation') || null,
        component: "Log_Export", severity: "warn", code: "LOG_EXPORT_FAILED", tripId: null, details: { message: String(e && e.message || e) } }));
}
