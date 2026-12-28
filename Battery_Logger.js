// Battery_Logger.js: measures the real battery use. It changes no plan and no estimate.
//
// The planning task runs it after each successful read of the car, so it adds no
// request to the car. Two readings give one interval. Intervals join into one record:
//   drive   the distance changed (one trip, also when a sync ran during the drive)
//   wait    parked without a charger
//   charge  plugged in or charged; not used for a rate
//
// Inputs:  %usable_battery_level, %odometer, %outside_temp, %sentry_mode, %climate_on,
//          %charging_state, %charge_energy_added (from the car); globals %Car_Loc,
//          %Car_Connected, %Car_Parked_At, %Max_Range
// Writes:  TDS_Battery_Log.json (only writer). It holds places and times, so it stays on
//          the phone. Once a week the log gets rates and counts, which Log_Export copies.
(function() {

// TESLA_CONFIG.json (gitignored) overrides device setup; see TESLA_CONFIG.example.json.
var TESLA_CFG = {};
try { TESLA_CFG = JSON.parse(readFile("Tasker/Tesla/TESLA_CONFIG.json") || "{}"); } catch (e) { TESLA_CFG = {}; }
var DATA_ROOT = (TESLA_CFG && typeof TESLA_CFG.dataRoot === "string" && TESLA_CFG.dataRoot) || "Tasker/Tesla/Data/";
if (DATA_ROOT.charAt(DATA_ROOT.length - 1) !== "/") { DATA_ROOT += "/"; }

const LOG_PATH = DATA_ROOT + "TDS_Battery_Log.json";
const CORRUPT_PATH = DATA_ROOT + "TDS_Battery_Log_Corrupt.json";
const SCHEMA_VERSION = 1;
const MIN_DRIVE_DISTANCE = 0.5;        // odometer units; less is parking or a position on the drive
const KEEP_SECS = 120 * 86400;
const MAX_RECORDS = 1000;
const REPORT_SECS = 7 * 86400;         // more often would show single trips
const MAX_PARKED_IN_DRIVE_SECS = 1800; // a longer stop hides the use of the drive
const DEFAULT_MAX_RANGE = 330;         // the same fallback as Dashboard.js
const PLUGGED = /^(charging|complete|stopped|nopower|starting)$/i;

function logEvent(severity, code, details) {
  flash(JSON.stringify({ timestamp: Math.floor(Date.now() / 1000), generationId: global("TDS_Active_Generation") || null,
    component: "Battery_Logger", severity: severity, code: code, tripId: null, details: details || {} }));
}

// A value that the car did not give is empty or is still the variable name.
function text(name) {
  const v = String(local(name) || "").trim();
  return v.indexOf("%") === -1 ? v : "";
}
function number(name) {
  const v = text(name);
  return v !== "" && isFinite(Number(v)) ? Number(v) : null;
}
function flag(name) {
  const v = text(name).toLowerCase();
  return v === "true" ? true : (v === "false" ? false : null);
}

function takeReading(now) {
  const place = /^(-?\d+\.\d+),(-?\d+\.\d+)$/.exec(global("Car_Loc") || "");
  return { t: now, battery: number("usable_battery_level"), odometer: number("odometer"), temp: number("outside_temp"),
    sentry: flag("sentry_mode"), climate: flag("climate_on"), plugged: PLUGGED.test(text("charging_state")),
    energy: number("charge_energy_added"), inCar: global("Car_Connected") === "true",
    place: place ? Number(place[1]).toFixed(4) + "," + Number(place[2]).toFixed(4) : "" };
}

function loadLog() {
  const empty = { schemaVersion: SCHEMA_VERSION, last: null, records: [], report: null, reportAt: 0 };
  let raw = "";
  try { raw = readFile(LOG_PATH) || ""; } catch (e) { raw = ""; } // no file on the first run
  if (!raw || raw.charAt(0) === "%") return empty;
  try {
    const log = JSON.parse(raw);
    if (log && log.schemaVersion === SCHEMA_VERSION && Array.isArray(log.records)) return log;
  } catch (e) { /* reported below */ }
  writeFile(CORRUPT_PATH, raw, false);
  logEvent("warn", "BATTERY_LOG_CORRUPT", { reason: "a copy was kept and a new log started" });
  return empty;
}

function newRecord(kind, from) {
  return { kind: kind, start: from.t, end: from.t, from: from.place, to: from.place, distance: 0, used: 0, reads: 0,
    parkedSecs: 0, tempSum: 0, tempCount: 0, sentryOn: 0, sentryOff: 0, climateOn: 0 };
}

function addTo(record, prev, now, distance, parkedSecs) {
  record.end = now.t;
  record.to = now.place;
  record.distance = Math.round((record.distance + distance) * 100) / 100;
  record.used = Math.round((record.used + prev.battery - now.battery) * 100) / 100;
  record.reads++;
  record.parkedSecs += parkedSecs;
  if (now.temp !== null) { record.tempSum += now.temp; record.tempCount++; }
  // Sentry is off while the user is in the car, so only a parked reading counts.
  if (!now.inCar && now.sentry === true) record.sentryOn++;
  if (!now.inCar && now.sentry === false) record.sentryOff++;
  if (now.climate === true) record.climateOn++;
}

// Adds the interval between two readings. False: wait for a later reading.
function addInterval(log, prev, now, parkedAt) {
  const distance = now.odometer - prev.odometer;
  const moved = distance >= MIN_DRIVE_DISTANCE;
  const open = log.records.length > 0 ? log.records[log.records.length - 1] : null;
  const parkedSince = parkedAt >= prev.t && parkedAt <= now.t;
  const sameDrive = !!open && open.kind === "drive" && open.parkedSecs === 0 && prev.inCar;
  const charged = now.battery > prev.battery || (now.energy !== null && prev.energy !== null && now.energy > prev.energy);

  let kind = moved ? "drive" : "wait";
  if (prev.plugged || now.plugged || charged) {
    // The car is unplugged just before a drive and plugged in just after it. That
    // drive is still valid when the level did not rise.
    if (!moved || charged) kind = "charge";
  } else if (!moved && prev.inCar && now.inCar && !parkedSince) {
    if (!sameDrive) return false;      // still in the car at the start of a drive
    kind = "drive";                    // slow traffic
  }

  let record = open;
  const joins = !!open && open.kind === kind && (kind === "drive" ? sameDrive : true);
  if (!joins) {
    record = newRecord(kind, prev);
    if (kind === "wait" && !prev.inCar) {
      if (prev.sentry === true) record.sentryOn++;
      if (prev.sentry === false) record.sentryOff++;
    }
    log.records.push(record);
  }
  addTo(record, prev, now, distance, kind === "drive" && parkedSince ? now.t - parkedAt : 0);
  return true;
}

function round1(n) { return Math.round(n * 10) / 10; }

// Rates and counts only: this is the part that can leave the phone.
function makeReport(log) {
  const sum = { drives: 0, distance: 0, driveUsed: 0, onSecs: 0, onUsed: 0, onReads: 0, offSecs: 0, offUsed: 0, offReads: 0 };
  log.records.forEach(function (r) {
    if (r.kind === "drive" && r.parkedSecs <= MAX_PARKED_IN_DRIVE_SECS) {
      sum.drives++; sum.distance += r.distance; sum.driveUsed += r.used;
    }
    if (r.kind !== "wait") return;
    const side = r.sentryOn > 0 && r.sentryOff === 0 ? "on" : (r.sentryOff > 0 && r.sentryOn === 0 ? "off" : "");
    if (!side) return;
    sum[side + "Secs"] += r.end - r.start; sum[side + "Used"] += r.used; sum[side + "Reads"] += r.reads;
  });
  const perDay = function (value, secs) { return secs > 0 ? round1(value * 86400 / secs) : null; };
  const maxRange = parseFloat(global("Max_Range")) > 0 ? parseFloat(global("Max_Range")) : DEFAULT_MAX_RANGE;
  return { drives: sum.drives, drivePctPer100: sum.distance > 0 ? round1(sum.driveUsed * 100 / sum.distance) : null,
    presentPctPer100: round1(10000 / maxRange),
    sentryOnDays: round1(sum.onSecs / 86400), sentryOnPctPerDay: perDay(sum.onUsed, sum.onSecs), sentryOnReadsPerDay: perDay(sum.onReads, sum.onSecs),
    sentryOffDays: round1(sum.offSecs / 86400), sentryOffPctPerDay: perDay(sum.offUsed, sum.offSecs), sentryOffReadsPerDay: perDay(sum.offReads, sum.offSecs) };
}

try {
  const now = takeReading(Math.floor(Date.now() / 1000));
  if (now.battery === null || now.odometer === null) {
    logEvent("info", "BATTERY_READING_MISSING", { reason: now.battery === null ? "no battery level" : "no odometer" });
    return;
  }
  if (now.battery < 0 || now.battery > 100 || now.odometer <= 0) {
    logEvent("warn", "BATTERY_READING_REJECTED", { reason: "value out of range" });
    return;
  }

  const log = loadLog();
  const prev = log.last;
  let used = true;
  if (prev && (now.odometer < prev.odometer || now.t <= prev.t)) {
    logEvent("warn", "BATTERY_READING_REJECTED", { reason: "the distance or the clock went back" });
  } else if (prev) {
    used = addInterval(log, prev, now, parseInt(global("Car_Parked_At"), 10) || 0);
  }
  if (used) log.last = now;

  log.records = log.records.filter(function (r) { return now.t - r.end <= KEEP_SECS; }).slice(-MAX_RECORDS);
  if (!log.reportAt) log.reportAt = now.t;
  if (now.t - log.reportAt >= REPORT_SECS) {
    log.report = makeReport(log);
    log.reportAt = now.t;
  }
  if (writeFile(LOG_PATH, JSON.stringify(log), false) === false) throw new Error("writeFile returned false");
  logEvent("info", "BATTERY_READING_SAVED");
  // Each sync starts a new log, so repeat the weekly report.
  if (log.report) logEvent("info", "BATTERY_USE_REPORT", log.report);
} catch (e) {
  logEvent("warn", "BATTERY_LOG_FAILED", { message: String(e && e.message || e) });
}

})();
