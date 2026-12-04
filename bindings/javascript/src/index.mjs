/*
 * CelestialCalendar:
 *   A C++23-style library that performs astronomical calculations and date conversions between
 *   Gregorian and Chinese Lunar calendars.
 *
 * Copyright (C) 2026 Ningqi Wang (0xf3cd)
 * Email: nq.maigre@gmail.com
 * Repo : https://github.com/0xf3cd/celestial-calendar
 *
 * SPDX-License-Identifier: MIT
 */

import createWasmModule from "./celestial-jieqi.mjs";

import { BINDINGS, C_DECLARATIONS, CHART_CODES, LAYOUTS, PROTOCOLS } from "./bindings.mjs";
import {
  MAX_CIVIL_YEAR,
  booleanValue,
  civilDateTime,
  civilDateTimeResult,
  enumValue,
  finiteNumber,
  gregorianDate,
  nativeCivilDateTime,
  nativeGregorianDate,
  rangedInteger,
  requiredRecord,
} from "./validation.mjs";

const WASM_URL = new URL("./celestial-jieqi.wasm", import.meta.url);
const UTF8 = new TextDecoder("utf-8", { fatal: true });
// Bound synchronous work and caller-owned WASM memory independently of native domains.
const MAX_NEW_MOON_COUNT = 4_096;
const MAX_OUTPUT_BYTES = 16 * 1024 * 1024;
const CODES = C_DECLARATIONS.constants;

const MOON_PHASE = Object.freeze({ new: 0, firstQuarter: 1, full: 2, lastQuarter: 3 });
const LUNAR_ALGORITHM = Object.freeze({ algo1: 1, algo2: 2, algo3: 3 });
const BINDING_BY_NAME = Object.freeze(Object.fromEntries(BINDINGS.map((entry) => [entry.cName, entry])));

export const Jieqi = Object.freeze({
  LICHUN: 0,
  YUSHUI: 1,
  JINGZHE: 2,
  CHUNFEN: 3,
  QINGMING: 4,
  GUYU: 5,
  LIXIA: 6,
  XIAOMAN: 7,
  MANGZHONG: 8,
  XIAZHI: 9,
  XIAOSHU: 10,
  DASHU: 11,
  LIQIU: 12,
  CHUSHU: 13,
  BAILU: 14,
  QIUFEN: 15,
  HANLU: 16,
  SHUANGJIANG: 17,
  LIDONG: 18,
  XIAOXUE: 19,
  DAXUE: 20,
  DONGZHI: 21,
  XIAOHAN: 22,
  DAHAN: 23,
});

let moduleInstance;
let initialization;

export class CelestialError extends Error {
  constructor(operation, message, recorded) {
    super(message);
    this.name = "CelestialError";
    this.operation = operation;
    this.recorded = recorded;
  }
}

export function init() {
  if (initialization === undefined) {
    const locateFile = (path, prefix) => path.endsWith(".wasm") ? WASM_URL.href : `${prefix}${path}`;
    initialization = createWasmModule({ locateFile }).then(
      (value) => {
        moduleInstance = value;
      },
      (error) => {
        initialization = undefined;
        throw error;
      },
    );
  }
  return initialization;
}

const requireModule = (operation) => {
  if (moduleInstance === undefined) {
    throw new CelestialError(operation, `Call and await init() before ${operation}().`, false);
  }
  return moduleInstance;
};

const bindingOf = (cName) => {
  const entry = BINDING_BY_NAME[cName];
  if (entry === undefined) throw new Error(`Unknown internal binding: ${cName}`);
  return entry;
};

const nativeInteger = (value, name, type = "int32_t") => {
  const unsigned = type.startsWith("uint");
  const width = Number(type.match(/\d+/)[0]);
  return rangedInteger(value, name, unsigned ? 0 : -(2 ** (width - 1)), 2 ** (unsigned ? width : width - 1) - 1);
};

const malformed = (operation, field) => {
  throw new CelestialError(operation, `Invalid native result: ${field}.`, false);
};

const nativeFinite = (value, operation, field) => {
  if (!Number.isFinite(value)) malformed(operation, field);
  return value;
};

const nativeCode = (value, prefix, operation, field) => {
  if (!Object.entries(CODES).some(([name, code]) => name.startsWith(prefix)
    && !name.endsWith("_DEFAULT") && code === value)) malformed(operation, field);
  return value;
};

const isPhysicalTarget = (code) => code < CHART_CODES.targets.meanAscending;

const allocate = (M, bytes, operation) => {
  if (!Number.isSafeInteger(bytes) || bytes <= 0 || bytes > MAX_OUTPUT_BYTES) {
    throw new CelestialError(operation, `${operation} exceeds the binding's 16 MiB output limit.`, false);
  }
  const ptr = M._malloc(bytes);
  if (ptr === 0) {
    throw new CelestialError(operation, `${operation} failed to allocate the WASM output buffer.`, false);
  }
  return ptr;
};

const readField = (M, ptr, field) => {
  const address = ptr + field.offset;
  switch (field.type) {
    case "bool": return M.HEAPU8[address];
    case "uint8_t": return M.HEAPU8[address];
    case "uint16_t": return M.HEAPU16[address >> 1];
    case "int32_t": return M.HEAP32[address >> 2];
    case "uint32_t": return M.HEAPU32[address >> 2];
    case "double": return M.HEAPF64[address >> 3];
    default: throw new Error(`Unknown internal field type: ${field.type}`);
  }
};

const readLayout = (M, ptr, layoutName) => Object.fromEntries(
  LAYOUTS[layoutName].fields.map((field) => [field.name, readField(M, ptr, field)]),
);

const checkError = (M, operation) => {
  const kind = M._celestial_last_error_kind() >>> 0;
  if (kind === CODES.CELESTIAL_ERROR_NONE) return;
  const message = M.ccall("celestial_last_error", "string", [], []);
  if (kind === CODES.CELESTIAL_ERROR_INVALID_INPUT) throw new RangeError(message || `${operation} rejected its input.`);
  nativeCode(kind, "CELESTIAL_ERROR_", operation, "error kind");
  throw new CelestialError(operation, message || `${operation} failed.`, true);
};

const readCivilResult = (value, operation) => {
  try {
    return civilDateTimeResult(civilDateTime(value, "native civil result", -MAX_CIVIL_YEAR));
  } catch {
    malformed(operation, "civil date/time");
  }
};

const callSret = (cName, operation, args) => {
  const M = requireModule(operation);
  const binding = bindingOf(cName);
  const layoutName = binding.result.slice("sret:".length);
  const layout = LAYOUTS[layoutName];
  const ptr = allocate(M, layout.size, operation);

  try {
    M[binding.wasmName](ptr, ...args);
    checkError(M, operation);
    if (readField(M, ptr, layout.fields.find((field) => field.name === "valid")) !== 1) {
      malformed(operation, "valid");
    }
    const value = readLayout(M, ptr, layoutName);
    for (const field of layout.fields) {
      if (field.type === "double") nativeFinite(value[field.name], operation, field.name);
      if (field.type === "bool" && value[field.name] !== 0 && value[field.name] !== 1) malformed(operation, field.name);
    }
    return value;
  } finally {
    M._free(ptr);
  }
};

const readDoubles = (M, ptr, count) => Array.from(
  { length: count },
  (_, index) => M.HEAPF64[(ptr >> 3) + index],
);

const isCountFillProtocol = (protocol, binding, parameters, argumentCount) => {
  const roles = ["count_parameter", "slots_parameter", "capacity_parameter"];
  return protocol !== null && typeof protocol === "object" && !Array.isArray(protocol)
    && [...roles, "kind", "legal_empty", "total_must_match", "written_policy", "null_slots_requires_zero_capacity", "error_channel"]
      .every((name) => Object.hasOwn(protocol, name))
    && protocol.kind === "count-fill" && binding.result === protocol.kind
    && typeof protocol.legal_empty === "boolean" && protocol.total_must_match === true
    && protocol.written_policy === "min-total-capacity" && protocol.error_channel === "kind"
    && protocol.null_slots_requires_zero_capacity === true && Array.isArray(parameters)
    && parameters.length === argumentCount + roles.length
    && roles.every((role, index) => typeof protocol[role] === "string" && protocol[role].length > 0
      && protocol[role] === parameters.at(index - roles.length)?.name);
};

const countThenFill = (cName, operation, args, layoutName = null, readRecord = readLayout) => {
  const M = requireModule(operation);
  const binding = bindingOf(cName);
  const protocol = PROTOCOLS?.[cName];
  const parameters = C_DECLARATIONS.functions?.[cName]?.parameters;
  if (!isCountFillProtocol(protocol, binding, parameters, args.length)) {
    malformed(operation, "count/fill protocol");
  }
  const countPtr = allocate(M, 4, operation);

  try {
    // Both passes must write their total, including an empty success.
    M.HEAPU32[countPtr >> 2] = 0xFFFFFFFF;
    const queried = M[binding.wasmName](...args, countPtr, 0, 0);
    checkError(M, operation);
    const count = M.HEAPU32[countPtr >> 2];
    if (queried !== 0) malformed(operation, "count query wrote records");
    if (count === 0) {
      if (!protocol.legal_empty) malformed(operation, "unexpected empty result");
      return [];
    }

    const stride = layoutName === null ? 8 : LAYOUTS[layoutName].size;
    const slots = allocate(M, count * stride, operation);
    try {
      if (layoutName === null) M.HEAPF64.fill(NaN, slots >> 3, (slots >> 3) + count);
      else {
        M.HEAPU8.fill(0xA5, slots, slots + count * stride);
        for (let index = 0; index < count; ++index) {
          for (const field of LAYOUTS[layoutName].fields) {
            if (field.type === "double") M.HEAPF64[(slots + index * stride + field.offset) >> 3] = NaN;
          }
        }
      }
      M.HEAPU32[countPtr >> 2] = 0xFFFFFFFF;
      const written = M[binding.wasmName](...args, countPtr, slots, count);
      checkError(M, operation);
      if (written !== count || M.HEAPU32[countPtr >> 2] !== count) {
        malformed(operation, "changed fill total");
      }
      return layoutName === null
        ? readDoubles(M, slots, count).map((value) => nativeFinite(value, operation, "moment"))
        : Array.from({ length: count }, (_, index) => readRecord(M, slots + index * stride, layoutName));
    } finally {
      M._free(slots);
    }
  } finally {
    M._free(countPtr);
  }
};

const ut1ToJd = (ut1) => {
  const operation = "time.ut1ToJd";
  requireModule(operation);
  const value = nativeCivilDateTime(ut1, "ut1");
  return callSret("celestial_ut1_to_jd", operation, [value.year, value.month, value.day, value.fraction]).value;
};

const ut1ToJde = (ut1) => {
  const operation = "time.ut1ToJde";
  requireModule(operation);
  const value = nativeCivilDateTime(ut1, "ut1");
  return callSret("celestial_ut1_to_jde", operation, [value.year, value.month, value.day, value.fraction]).value;
};

const jdeToUt1 = (jde) => {
  const operation = "time.jdeToUt1";
  requireModule(operation);
  const value = callSret("celestial_jde_to_ut1", operation, [finiteNumber(jde, "jde")]);
  return readCivilResult(value, operation);
};

const utcToJde = (utc) => {
  const operation = "time.utcToJde";
  requireModule(operation);
  const value = nativeCivilDateTime(utc, "utc");
  return callSret("celestial_utc_to_jde", operation, [value.year, value.month, value.day, value.fraction]).value;
};

const jdeToUtc = (jde) => {
  const operation = "time.jdeToUtc";
  requireModule(operation);
  const value = callSret("celestial_jde_to_utc", operation, [finiteNumber(jde, "jde")]);
  return readCivilResult(value, operation);
};

const localApparentSiderealTime = (jdUt1, longitudeDeg) => {
  const operation = "time.localApparentSiderealTime";
  requireModule(operation);
  const jd = finiteNumber(jdUt1, "jdUt1");
  const longitude = finiteNumber(longitudeDeg, "longitudeDeg");
  const value = callSret("celestial_local_apparent_sidereal_time", operation, [jd, longitude]).value;
  if (value < 0 || value >= 360) malformed(operation, "sidereal angle");
  return value;
};

const deltaT = (year, model = "default") => {
  const operation = "time.deltaT";
  requireModule(operation);
  const decimalYear = finiteNumber(year, "year");
  const modelCode = enumValue(model, "model", CHART_CODES.models);
  const value = callSret("celestial_delta_t", operation, [decimalYear, modelCode]);
  nativeCode(value.model_identity_code, "CELESTIAL_DELTA_T_MODEL_", operation, "model_identity_code");
  if (modelCode !== CODES.CELESTIAL_DELTA_T_MODEL_DEFAULT && value.model_identity_code !== modelCode) {
    malformed(operation, "model_identity_code does not match selection");
  }
  return value.value;
};

const coordinate = (value, operation, distanceName) => {
  if (value.lon < 0 || value.lon >= 360 || value.lat < -90 || value.lat > 90 || value.r <= 0) {
    malformed(operation, "coordinate");
  }
  return { longitudeDeg: value.lon, latitudeDeg: value.lat, [distanceName]: value.r };
};

const sunApparentGeocentricCoordinate = (jde) => {
  const operation = "sun.apparentGeocentricCoordinate";
  requireModule(operation);
  const value = callSret("celestial_sun_apparent_geocentric_coord", operation, [finiteNumber(jde, "jde")]);
  return coordinate(value, operation, "distanceAu");
};

const longitudeCrossings = (year, longitudeDeg) => {
  const operation = "sun.longitudeCrossings";
  const M = requireModule(operation);
  const checkedYear = nativeInteger(year, "year");
  const longitude = finiteNumber(longitudeDeg, "longitudeDeg");
  const discriminant = callSret("celestial_solar_lon_root_discriminant", operation, [checkedYear, longitude]);
  if (discriminant.count > 2) malformed(operation, "root count");
  if (discriminant.count === 0) return [];

  const slots = allocate(M, discriminant.count * 8, operation);
  try {
    M.HEAPF64.fill(NaN, slots >> 3, (slots >> 3) + discriminant.count);
    const written = M._celestial_solar_lon_roots(checkedYear, longitude, slots, discriminant.count);
    checkError(M, operation);
    if (written !== discriminant.count) {
      malformed(operation, "root fill count");
    }
    return readDoubles(M, slots, written).map((value) => nativeFinite(value, operation, "root"));
  } finally {
    M._free(slots);
  }
};

const equationOfTime = (jde) => {
  const operation = "sun.equationOfTime";
  requireModule(operation);
  return callSret("celestial_equation_of_time", operation, [finiteNumber(jde, "jde")]).value;
};

const apparentSolarTime = (utc, longitudeDeg) => {
  const operation = "sun.apparentSolarTime";
  requireModule(operation);
  const value = nativeCivilDateTime(utc, "utc");
  const longitude = finiteNumber(longitudeDeg, "longitudeDeg");
  const result = callSret(
    "celestial_apparent_solar_time",
    operation,
    [value.year, value.month, value.day, value.fraction, longitude],
  );
  return readCivilResult(result, operation);
};

const moonApparentGeocentricCoordinate = (jde) => {
  const operation = "moon.apparentGeocentricCoordinate";
  requireModule(operation);
  const value = callSret("celestial_moon_apparent_geocentric_coord", operation, [finiteNumber(jde, "jde")]);
  return coordinate(value, operation, "distanceKm");
};

const illumination = (jde) => {
  const operation = "moon.illumination";
  requireModule(operation);
  const value = callSret("celestial_moon_illumination", operation, [finiteNumber(jde, "jde")]);
  if (value.illumination < 0 || value.illumination > 1 || value.elongation_deg < 0 || value.elongation_deg >= 360) {
    malformed(operation, "illumination");
  }
  return { fraction: value.illumination, elongationDeg: value.elongation_deg };
};

const brightLimbPositionAngle = (jde) => {
  const operation = "moon.brightLimbPositionAngle";
  requireModule(operation);
  const value = callSret("celestial_moon_position_angle", operation, [finiteNumber(jde, "jde")]).angle_deg;
  if (value < 0 || value >= 360) malformed(operation, "position angle");
  return value;
};

const phaseMoments = (year, phase) => {
  const operation = "moon.phaseMoments";
  requireModule(operation);
  const checkedYear = nativeInteger(year, "year");
  const phaseKind = enumValue(phase, "phase", MOON_PHASE);
  return countThenFill("celestial_moon_phase_moments", operation, [checkedYear, phaseKind]);
};

const newMoonsAfter = (jde, count) => {
  const operation = "moon.newMoonsAfter";
  const M = requireModule(operation);
  const start = finiteNumber(jde, "jde");
  const checkedCount = rangedInteger(count, "count", 0, MAX_NEW_MOON_COUNT);
  if (checkedCount === 0) return [];

  const slots = allocate(M, checkedCount * 8, operation);
  try {
    M.HEAPF64.fill(NaN, slots >> 3, (slots >> 3) + checkedCount);
    const written = M._celestial_new_moons_after_jde(start, slots, checkedCount);
    checkError(M, operation);
    if (written !== checkedCount) malformed(operation, "requested fill count");
    return readDoubles(M, slots, written).map((value) => nativeFinite(value, operation, "new moon"));
  } finally {
    M._free(slots);
  }
};

const newMoonsInYear = (year) => {
  const operation = "moon.newMoonsInYear";
  requireModule(operation);
  const checkedYear = nativeInteger(year, "year");
  return countThenFill("celestial_new_moons_in_year", operation, [checkedYear]);
};

const jieqiMoment = (year, index) => {
  const operation = "jieqi.moment";
  requireModule(operation);
  const checkedYear = nativeInteger(year, "year");
  const checkedIndex = nativeInteger(index, "index", "uint8_t");
  const value = callSret("celestial_query_jieqi_moment", operation, [checkedYear, checkedIndex]);
  if (value.jq_idx !== checkedIndex || !Object.values(Jieqi).includes(value.jq_idx)) malformed(operation, "jq_idx");
  return {
    jieqi: value.jq_idx,
    momentUt1: readCivilResult({ year: value.y, month: value.m, day: value.d, fraction: value.frac }, operation),
  };
};

const jieqiName = (index) => {
  const operation = "jieqi.name";
  const M = requireModule(operation);
  const checkedIndex = nativeInteger(index, "index", "uint8_t");
  const required = M._celestial_get_jieqi_name(checkedIndex, 0, 0) >>> 0;
  checkError(M, operation);
  if (required <= 1) malformed(operation, "required string size");
  const ptr = allocate(M, required, operation);

  try {
    M.HEAPU8.fill(0xFF, ptr, ptr + required);
    const writtenSize = M._celestial_get_jieqi_name(checkedIndex, ptr, required) >>> 0;
    checkError(M, operation);
    if (writtenSize !== required || M.HEAPU8[ptr + required - 1] !== 0
      || M.HEAPU8.subarray(ptr, ptr + required - 1).includes(0)) malformed(operation, "string fill/termination");
    try {
      return UTF8.decode(M.HEAPU8.slice(ptr, ptr + required - 1));
    } catch {
      malformed(operation, "UTF-8 string");
    }
  } finally {
    M._free(ptr);
  }
};

const supportedYearRange = (algorithm) => {
  const operation = "lunar.supportedYearRange";
  requireModule(operation);
  const nativeAlgorithm = enumValue(algorithm, "algorithm", LUNAR_ALGORITHM);
  const value = callSret("celestial_get_supported_lunar_year_range", operation, [nativeAlgorithm]);
  if (value.start > value.end) malformed(operation, "lunar year range");
  return { start: value.start, end: value.end };
};

const yearInfo = (algorithm, year) => {
  const operation = "lunar.yearInfo";
  requireModule(operation);
  const nativeAlgorithm = enumValue(algorithm, "algorithm", LUNAR_ALGORITHM);
  const checkedYear = nativeInteger(year, "year");
  const value = callSret("celestial_get_lunar_year_info", operation, [nativeAlgorithm, checkedYear]);
  if (value.leap_month > 12) malformed(operation, "leap_month");
  try { gregorianDate({ year: value.year, month: value.month, day: value.day }, "native first day", -MAX_CIVIL_YEAR); }
  catch { malformed(operation, "lunar first day"); }
  const monthCount = value.leap_month === 0 ? 12 : 13;
  const monthLengths = Array.from(
    { length: monthCount },
    (_, index) => ((value.month_len >> index) & 1) === 1 ? 30 : 29,
  );
  return {
    firstDay: { year: value.year, month: value.month, day: value.day },
    leapMonth: value.leap_month === 0 ? null : value.leap_month,
    monthLengths,
  };
};

const fromGregorian = (algorithm, date) => {
  const operation = "lunar.fromGregorian";
  requireModule(operation);
  const nativeAlgorithm = enumValue(algorithm, "algorithm", LUNAR_ALGORITHM);
  const value = nativeGregorianDate(date, "date");
  const result = callSret(
    "celestial_gregorian_to_lunar",
    operation,
    [nativeAlgorithm, value.year, value.month, value.day],
  );
  if (result.month < 1 || result.month > 12 || result.day < 1 || result.day > 30) malformed(operation, "lunar date");
  return { year: result.year, month: result.month, day: result.day, isLeap: result.is_leap === 1 };
};

const toGregorian = (algorithm, date) => {
  const operation = "lunar.toGregorian";
  requireModule(operation);
  const nativeAlgorithm = enumValue(algorithm, "algorithm", LUNAR_ALGORITHM);
  requiredRecord(date, "date", ["year", "month", "day", "isLeap"], ["fraction"]);
  const year = nativeInteger(date.year, "date.year");
  const month = nativeInteger(date.month, "date.month", "uint8_t");
  const day = nativeInteger(date.day, "date.day", "uint8_t");
  const isLeap = booleanValue(date.isLeap, "date.isLeap");
  const value = callSret("celestial_lunar_to_gregorian", operation, [nativeAlgorithm, year, month, isLeap, day]);
  try { return gregorianDate({ year: value.year, month: value.month, day: value.day }, "native date", -MAX_CIVIL_YEAR); }
  catch { malformed(operation, "Gregorian date"); }
};

const malformedChart = (field) => {
  throw new CelestialError("chart.snapshot", `Invalid native chart field: ${field}.`, false);
};

const chartFinite = (value, field) => {
  if (!Number.isFinite(value)) malformedChart(field);
  return value;
};

const chartLongitude = (value, field) => {
  chartFinite(value, field);
  if (value < 0 || value >= 360) malformedChart(field);
  return value;
};

const chartField = (layout, name) => LAYOUTS[layout].fields.find((field) => field.name === name);
const readChartField = (M, ptr, layout, name) => readField(M, ptr, chartField(layout, name));

const readChartSnapshot = (M, ptr) => {
  const readSnapshot = (name) => readChartField(M, ptr, "CelestialChartSnapshot", name);
  nativeCode(readSnapshot("delta_t_identity_code"), "CELESTIAL_DELTA_T_MODEL_", "chart.snapshot", "delta_t_identity_code");
  nativeCode(readSnapshot("nutation_identity_code"), "CELESTIAL_NUTATION_MODEL_", "chart.snapshot", "nutation_identity_code");
  const bodyField = chartField("CelestialChartSnapshot", "bodies");
  const targetCount = Object.keys(CHART_CODES.targets).length;
  if (Number(bodyField.type.match(/\[(\d+)\]$/)[1]) !== targetCount) malformedChart("body count");
  const bodiesPtr = ptr + bodyField.offset;
  const bodies = Object.entries(CHART_CODES.targets).map(([target, code], index) => {
    const bodyPtr = bodiesPtr + index * LAYOUTS.CelestialChartBody.size;
    const readBody = (name) => readChartField(M, bodyPtr, "CelestialChartBody", name);
    const isNode = !isPhysicalTarget(code);
    const present = CHART_CODES.present.latitude | (isNode ? 0 : CHART_CODES.present.distance);
    if (readBody("target_code") !== code) malformedChart(`bodies[${index}].target_code`);
    nativeCode(readBody("source_code"), "CELESTIAL_POSITION_SOURCE_", "chart.snapshot", `${target}.source_code`);
    if (readBody("present_fields") !== present) malformedChart(`${target}.present_fields`);
    const latitudeDeg = chartFinite(readBody("latitude_deg"), `${target}.latitude_deg`);
    if (latitudeDeg < -90 || latitudeDeg > 90 || (isNode && latitudeDeg !== 0)) {
      malformedChart(`${target}.latitude_deg`);
    }
    // Node distance storage is absent, not a numeric sentinel.
    const distanceAu = isNode ? null : chartFinite(readBody("distance_au"), `${target}.distance_au`);
    if (!isNode && distanceAu <= 0) malformedChart(`${target}.distance_au`);
    return {
      target,
      longitudeDeg: chartLongitude(readBody("longitude_deg"), `${target}.longitude_deg`),
      latitudeDeg,
      distanceAu,
      longitudeRateDegPerTtDay: chartFinite(
        readBody("longitude_rate_deg_per_tt_day"),
        `${target}.longitude_rate_deg_per_tt_day`,
      ),
    };
  });

  const housesPtr = ptr + chartField("CelestialChartSnapshot", "houses").offset;
  const houseAngle = (name) => chartLongitude(
    readChartField(M, housesPtr, "CelestialChartHouses", name),
    `houses.${name}`,
  );
  const cuspField = chartField("CelestialChartHouses", "cusps_deg");
  const cuspCount = Number(cuspField.type.match(/\[(\d+)\]$/)[1]);
  return {
    times: {
      jdUt1: chartFinite(readSnapshot("jd_ut1"), "jd_ut1"),
      jdeTt: chartFinite(readSnapshot("jde_tt"), "jde_tt"),
    },
    bodies,
    houses: {
      ascendantDeg: houseAngle("ascendant_deg"),
      midheavenDeg: houseAngle("midheaven_deg"),
      descendantDeg: houseAngle("descendant_deg"),
      imumCoeliDeg: houseAngle("imum_coeli_deg"),
      cuspsDeg: readDoubles(M, housesPtr + cuspField.offset, cuspCount)
        .map((value, index) => chartLongitude(value, `houses.cusps_deg[${index}]`)),
    },
  };
};

const snapshot = (civil, options) => {
  const operation = "chart.snapshot";
  const M = requireModule(operation);
  const value = nativeCivilDateTime(civil, "civil");
  requiredRecord(options, "options", ["scale", "location", "system"], []);
  if (Reflect.ownKeys(options).some((key) => !["scale", "location", "system", "model"].includes(key))) {
    throw new TypeError("options must contain only: scale, location, system, model.");
  }
  const hasModel = Object.hasOwn(options, "model");
  if (!hasModel && "model" in options) {
    throw new TypeError("options.model must be an own property.");
  }
  const scale = enumValue(options.scale, "options.scale", CHART_CODES.scales);
  const location = requiredRecord(
    options.location,
    "options.location",
    ["latitudeDeg", "longitudeDeg"],
    [],
  );
  const latitude = finiteNumber(location.latitudeDeg, "options.location.latitudeDeg");
  const longitude = finiteNumber(location.longitudeDeg, "options.location.longitudeDeg");
  const system = enumValue(options.system, "options.system", CHART_CODES.systems);
  const model = hasModel ? options.model : undefined;
  const modelCode = enumValue(model === undefined ? "default" : model, "options.model", CHART_CODES.models);

  const binding = bindingOf("celestial_chart_snapshot");
  const ptr = allocate(M, LAYOUTS.CelestialChartSnapshot.size, operation);
  try {
    M[binding.wasmName](
      ptr,
      value.year,
      value.month,
      value.day,
      value.fraction,
      scale,
      latitude,
      longitude,
      system,
      modelCode,
    );
    checkError(M, operation);
    const valid = M.HEAPU8[ptr + chartField("CelestialChartSnapshot", "valid").offset];
    if (valid !== 1) malformedChart("valid");
    if (modelCode !== CODES.CELESTIAL_DELTA_T_MODEL_DEFAULT
      && readChartField(M, ptr, "CelestialChartSnapshot", "delta_t_identity_code") !== modelCode) {
      malformedChart("delta_t_identity_code does not match selection");
    }
    return readChartSnapshot(M, ptr);
  } finally {
    M._free(ptr);
  }
};

const observerPosition = (target, civil, options) => {
  const operation = "observer.position";
  const M = requireModule(operation);
  const physicalTargets = Object.fromEntries(
    Object.entries(CHART_CODES.targets).filter(([, code]) => isPhysicalTarget(code)),
  );
  const targetCode = enumValue(target, "target", physicalTargets);
  const value = nativeCivilDateTime(civil, "civil");
  requiredRecord(options, "options", ["scale", "observer"], []);
  const extraKeys = Reflect.ownKeys(options).some((key) => !["scale", "observer", "model", "refraction"].includes(key));
  const inheritedOption = ["model", "refraction"].some((key) => key in options && !Object.hasOwn(options, key));
  if (extraKeys || inheritedOption) throw new TypeError("options requires own scale/observer/model/refraction fields only.");
  const scale = enumValue(options.scale, "options.scale", CHART_CODES.scales);
  const site = requiredRecord(options.observer, "options.observer", ["latitudeDeg", "longitudeDeg", "elevationM"], []);
  const latitude = finiteNumber(site.latitudeDeg, "options.observer.latitudeDeg");
  const longitude = finiteNumber(site.longitudeDeg, "options.observer.longitudeDeg");
  const elevation = finiteNumber(site.elevationM, "options.observer.elevationM");
  const modelCode = enumValue(options.model === undefined ? "default" : options.model, "options.model", CHART_CODES.models);

  let refractionCode = CODES.CELESTIAL_REFRACTION_NONE;
  let temperature = 0;
  let pressure = 0;
  if (options.refraction !== undefined) {
    const weather = requiredRecord(options.refraction, "options.refraction", ["model"], []);
    const extraWeather = Reflect.ownKeys(weather).some((key) => !["model", "temperatureC", "pressureHpa"].includes(key));
    const inheritedWeather = ["temperatureC", "pressureHpa"].some((key) => key in weather && !Object.hasOwn(weather, key));
    if (extraWeather || inheritedWeather) throw new TypeError("refraction requires own model/temperatureC/pressureHpa fields only.");
    refractionCode = enumValue(weather.model, "options.refraction.model", {
      bennett: CODES.CELESTIAL_REFRACTION_BENNETT,
      saemundsson: CODES.CELESTIAL_REFRACTION_SAEMUNDSSON,
    });
    temperature = finiteNumber(weather.temperatureC === undefined ? 15 : weather.temperatureC, "temperatureC");
    pressure = finiteNumber(weather.pressureHpa === undefined ? 1013.25 : weather.pressureHpa, "pressureHpa");
  }

  const layout = LAYOUTS.CelestialTopocentricPosition;
  const ptr = allocate(M, layout.size, operation);
  const read = (name) => readField(M, ptr, layout.fields.find((field) => field.name === name));
  const finite = (name) => nativeFinite(read(name), operation, name);
  const angle = (name) => {
    const result = finite(name);
    if (result < 0 || result >= 360) malformed(operation, name);
    return result;
  };
  try {
    M[bindingOf("celestial_topocentric_position").wasmName](
      ptr, targetCode, value.year, value.month, value.day, value.fraction, scale, modelCode,
      latitude, longitude, elevation, refractionCode, temperature, pressure,
    );
    checkError(M, operation);
    if (read("valid") !== 1 || read("target_code") !== targetCode) malformed(operation, "valid/target_code");
    const sourceCode = nativeCode(read("source_code"), "CELESTIAL_POSITION_SOURCE_", operation, "source_code");
    const deltaCode = nativeCode(read("delta_t_identity_code"), "CELESTIAL_DELTA_T_MODEL_", operation, "delta_t_identity_code");
    if (modelCode !== CODES.CELESTIAL_DELTA_T_MODEL_DEFAULT && deltaCode !== modelCode) {
      malformed(operation, "resolved Delta T model differs from selection");
    }
    const raBit = CODES.CELESTIAL_PRESENT_RIGHT_ASCENSION;
    const azBit = CODES.CELESTIAL_PRESENT_AZIMUTH;
    const apparentBit = CODES.CELESTIAL_PRESENT_APPARENT_ALTITUDE;
    const mask = read("present_fields");
    if ((mask & ~(raBit | azBit | apparentBit)) !== 0
      || (refractionCode === CODES.CELESTIAL_REFRACTION_NONE && (mask & apparentBit))
      || (Math.abs(latitude) === 90 && (mask & azBit))) malformed(operation, "present_fields");
    const declinationDeg = finite("declination_deg");
    const altitudeDeg = finite("altitude_deg");
    const distanceAu = finite("distance_au");
    if (declinationDeg < -90 || declinationDeg > 90 || altitudeDeg < -90 || altitudeDeg > 90 || distanceAu <= 0) {
      malformed(operation, "declination/altitude/distance");
    }
    const apparentAltitudeDeg = mask & apparentBit ? finite("apparent_altitude_deg") : null;
    if (apparentAltitudeDeg !== null && (apparentAltitudeDeg < -1e-9 || apparentAltitudeDeg > 90)) {
      malformed(operation, "apparent_altitude_deg");
    }
    return Object.freeze({
      target,
      sourceCode,
      deltaTModel: Object.entries(CHART_CODES.models).find(([name, code]) => name !== "default" && code === deltaCode)[0],
      times: Object.freeze({ jdUt1: finite("jd_ut1"), jdeTt: finite("jde_tt") }),
      rightAscensionDeg: mask & raBit ? angle("right_ascension_deg") : null,
      declinationDeg,
      distanceAu,
      altitudeDeg,
      azimuthDeg: mask & azBit ? angle("azimuth_deg") : null,
      apparentAltitudeDeg,
    });
  } finally {
    M._free(ptr);
  }
};

const ALTITUDE_TARGETS = Object.freeze(Object.fromEntries(
  Object.entries(CHART_CODES.targets).filter(([, code]) => isPhysicalTarget(code)),
));
const ALTITUDE_SENSES = Object.freeze({
  below: CODES.CELESTIAL_ALTITUDE_SENSE_BELOW, above: CODES.CELESTIAL_ALTITUDE_SENSE_ABOVE,
});
const EVENT_DIRECTIONS = Object.freeze({
  [CODES.CELESTIAL_EVENT_DIRECTION_INCREASING]: "increasing",
  [CODES.CELESTIAL_EVENT_DIRECTION_DECREASING]: "decreasing",
});

const altitudeCondition = (input) => {
  requiredRecord(input, "condition", ["target", "level", "sense"], []);
  if (Reflect.ownKeys(input).some((key) => !["target", "level", "sense"].includes(key))) {
    throw new TypeError("condition requires own target/level/sense fields only.");
  }
  const targetCode = enumValue(input.target, "condition.target", ALTITUDE_TARGETS);
  const senseCode = enumValue(input.sense, "condition.sense", ALTITUDE_SENSES);
  const level = requiredRecord(input.level, "condition.level", ["kind", "altitudeDeg"], []);
  enumValue(level.kind, "condition.level.kind", { geometric: 0, refracted: 1 });
  const allowed = level.kind === "geometric" ? ["kind", "altitudeDeg"] : ["kind", "altitudeDeg", "refraction"];
  if (Reflect.ownKeys(level).some((key) => !allowed.includes(key)) || ("refraction" in level && !Object.hasOwn(level, "refraction"))) {
    throw new TypeError("level fields must belong to its geometric or refracted convention.");
  }
  const altitudeDeg = finiteNumber(level.altitudeDeg, "condition.level.altitudeDeg");
  let refractionCode = CODES.CELESTIAL_REFRACTION_NONE;
  let temperatureC = 0;
  let pressureHpa = 0;
  let refraction;
  if (level.kind === "refracted") {
    requiredRecord(level, "condition.level", ["refraction"], []);
    const weather = requiredRecord(level.refraction, "refraction", ["model"], []);
    const keys = ["model", "temperatureC", "pressureHpa"];
    if (Reflect.ownKeys(weather).some((key) => !keys.includes(key))
      || keys.some((key) => key in weather && !Object.hasOwn(weather, key))) {
      throw new TypeError("refraction requires own model/temperatureC/pressureHpa fields only.");
    }
    refractionCode = enumValue(weather.model, "refraction.model", {
      bennett: CODES.CELESTIAL_REFRACTION_BENNETT, saemundsson: CODES.CELESTIAL_REFRACTION_SAEMUNDSSON,
    });
    temperatureC = finiteNumber(weather.temperatureC === undefined ? 15 : weather.temperatureC, "temperatureC");
    pressureHpa = finiteNumber(weather.pressureHpa === undefined ? 1013.25 : weather.pressureHpa, "pressureHpa");
    refraction = Object.freeze({ model: weather.model, temperatureC, pressureHpa });
  }
  return {
    condition: Object.freeze({
      target: input.target, sense: input.sense,
      level: Object.freeze(refraction === undefined ? { kind: "geometric", altitudeDeg }
        : { kind: "refracted", altitudeDeg, refraction }),
    }),
    native: { target_code: targetCode, sense_code: senseCode, refraction_code: refractionCode, reserved: 0,
      level_deg: altitudeDeg, temperature_c: temperatureC, pressure_hpa: pressureHpa },
  };
};

const physicalSource = (code) => code === 0 ? CODES.CELESTIAL_POSITION_SOURCE_SUN_VSOP87D
    : code === 1 ? CODES.CELESTIAL_POSITION_SOURCE_MOON_ELP2000_82B_TRUNC
      : code === 9 ? CODES.CELESTIAL_POSITION_SOURCE_PLUTO_PLUTO95_APPARENT : CODES.CELESTIAL_POSITION_SOURCE_PLANET_VSOP87D;

const positionSource = (code) => {
  if (isPhysicalTarget(code)) return physicalSource(code);
  if (code === CHART_CODES.targets.meanAscending || code === CHART_CODES.targets.meanDescending) {
    return CODES.CELESTIAL_POSITION_SOURCE_NODE_MEAN;
  }
  return CODES.CELESTIAL_POSITION_SOURCE_NODE_TRUE_MEEUS_FIVE_TERM;
};

const altitudeIdentities = (record, target, operation) => {
  const code = ALTITUDE_TARGETS[target];
  const source = physicalSource(code);
  if (record.target_code !== code || record.source_code !== source
    || record.delta_t_identity_code !== CODES.CELESTIAL_DELTA_T_MODEL_ALGO5) malformed(operation, "target/source/clock");
  return { sourceCode: source, deltaTModel: "algo5" };
};

const altitudeUnused = (record, fields, operation) => {
  for (const name of Object.keys(record)) {
    if (name !== "tag" && !fields.includes(name) && record[name] !== 0) malformed(operation, `unused ${name}`);
  }
};

const altitudeSpans = (states, events, start, end) => {
  const satisfied = states.map((state) => state.initiallySatisfied);
  let unsatisfied = satisfied.filter((value) => !value).length;
  let opening = start;
  const spans = [];
  for (let index = 0; index < events.length;) {
    const time = events[index].jdeTt;
    const wasActive = unsatisfied === 0;
    do {
      const event = events[index++];
      if (time === start) continue;
      const condition = event.conditionIndex;
      const above = event.direction === "increasing";
      const value = states[condition].condition.sense === "above" ? above : !above;
      unsatisfied += Number(!value) - Number(!satisfied[condition]);
      satisfied[condition] = value;
    } while (index < events.length && events[index].jdeTt === time);
    const active = unsatisfied === 0;
    if (wasActive && !active && opening < time) spans.push({ startJdeTt: opening, endJdeTt: time });
    else if (!wasActive && active) opening = time;
  }
  if (unsatisfied === 0 && opening < end) spans.push({ startJdeTt: opening, endJdeTt: end });
  return spans;
};

const decodeAltitude = (records, requested, target, start, end, kind, operation) => {
  if (kind === "transits") {
    let previous = -Infinity;
    return Object.freeze(records.map((record) => {
      altitudeUnused(record, ["target_code", "source_code", "delta_t_identity_code", "jde_tt"], operation);
      const time = nativeFinite(record.jde_tt, operation, "jde_tt");
      if (record.tag !== CODES.CELESTIAL_ALTITUDE_RECORD_UPPER_TRANSIT || time < start || time >= end || time <= previous) {
        malformed(operation, "transit tag/interval/order");
      }
      previous = time;
      return Object.freeze({ jdeTt: time, target, ...altitudeIdentities(record, target, operation) });
    }));
  }
  if (records.length < requested.length) malformed(operation, "missing condition metadata");
  const conditions = Object.freeze(requested.map(({ condition, native }, index) => {
    const record = records[index];
    altitudeUnused(record, ["condition_index", "target_code", "source_code", "delta_t_identity_code", "refraction_code",
      "sense_code", "initially_satisfied", "requested_level_deg", "geometric_level_deg", "temperature_c", "pressure_hpa"], operation);
    if (record.tag !== CODES.CELESTIAL_ALTITUDE_RECORD_CONDITION || record.condition_index !== index
      || ![0, 1].includes(record.initially_satisfied)) malformed(operation, "condition tag/index/state");
    for (const [field, expected] of [["refraction_code", native.refraction_code], ["sense_code", native.sense_code],
      ["requested_level_deg", native.level_deg], ["temperature_c", native.temperature_c], ["pressure_hpa", native.pressure_hpa]]) {
      if (record[field] !== expected) malformed(operation, `requested ${field}`);
    }
    const geometricLevelDeg = nativeFinite(record.geometric_level_deg, operation, "geometric_level_deg");
    if (geometricLevelDeg < -90 || geometricLevelDeg > 90
      || (condition.level.kind === "geometric" && geometricLevelDeg !== condition.level.altitudeDeg)) {
      malformed(operation, "resolved geometric level");
    }
    return Object.freeze({ condition, ...altitudeIdentities(record, condition.target, operation),
      geometricLevelDeg, initiallySatisfied: record.initially_satisfied === 1 });
  }));
  const events = [];
  const windows = [];
  let previous = [-Infinity, -1];
  for (const record of records.slice(requested.length)) {
    if (record.tag === CODES.CELESTIAL_ALTITUDE_RECORD_EVENT && windows.length === 0) {
      altitudeUnused(record, ["condition_index", "direction_code", "jde_tt"], operation);
      const time = nativeFinite(record.jde_tt, operation, "jde_tt");
      const index = record.condition_index;
      if (index >= conditions.length || time < start || time >= end || time < previous[0]
        || (time === previous[0] && index <= previous[1]) || !Object.hasOwn(EVENT_DIRECTIONS, record.direction_code)) {
        malformed(operation, "event association/interval/order/direction");
      }
      events.push(Object.freeze({ jdeTt: time, conditionIndex: index, direction: EVENT_DIRECTIONS[record.direction_code] }));
      previous = [time, index];
    } else if (record.tag === CODES.CELESTIAL_ALTITUDE_RECORD_WINDOW && kind === "windows") {
      altitudeUnused(record, ["jde_tt", "end_jde_tt"], operation);
      const left = nativeFinite(record.jde_tt, operation, "jde_tt");
      const right = nativeFinite(record.end_jde_tt, operation, "end_jde_tt");
      if (left < start || left >= right || right > end || (windows.length && windows.at(-1).endJdeTt >= left)) {
        malformed(operation, "window interval/order");
      }
      windows.push(Object.freeze({ startJdeTt: left, endJdeTt: right }));
    } else malformed(operation, "unexpected altitude tag/order");
  }
  if (kind === "windows") {
    const expected = altitudeSpans(conditions, events, start, end);
    if (expected.length !== windows.length || expected.some((span, index) => span.startJdeTt !== windows[index].startJdeTt
      || span.endJdeTt !== windows[index].endJdeTt)) malformed(operation, "window/state/event disagreement");
    return Object.freeze({ conditions, events: Object.freeze(events), windows: Object.freeze(windows) });
  }
  return Object.freeze({ condition: conditions[0], events: Object.freeze(events) });
};

const altitudeQuery = (kind, site, selection, startJdeTt, endJdeTt) => {
  const method = { altitude: "altitudeEvents", transits: "upperTransits", windows: "observingWindows" }[kind];
  const operation = `observer.${method}`;
  const M = requireModule(operation);
  requiredRecord(site, "observer", ["latitudeDeg", "longitudeDeg", "elevationM"], []);
  const location = [finiteNumber(site.latitudeDeg, "latitudeDeg"), finiteNumber(site.longitudeDeg, "longitudeDeg"),
    finiteNumber(site.elevationM, "elevationM")];
  const start = finiteNumber(startJdeTt, "startJdeTt");
  const end = finiteNumber(endJdeTt, "endJdeTt");
  if (kind === "transits") {
    const code = enumValue(selection, "target", ALTITUDE_TARGETS);
    const records = countThenFill("celestial_upper_transits", operation, [code, start, end, ...location], "CelestialAltitudeRecord");
    return decodeAltitude(records, [], selection, start, end, kind, operation);
  }
  if (kind === "windows" && !Array.isArray(selection)) throw new TypeError("conditions must be an array.");
  if (kind === "windows" && selection.length > 2048) {
    throw new CelestialError(operation, "condition list exceeds the native work budget.", false);
  }
  const requested = Array.from(kind === "altitude" ? [selection] : selection, altitudeCondition);
  const layout = LAYOUTS.CelestialAltitudeCondition;
  const inputs = requested.length ? allocate(M, requested.length * layout.size, operation) : 0;
  try {
    requested.forEach(({ native }, index) => {
      for (const field of layout.fields) {
        const address = inputs + index * layout.size + field.offset;
        if (field.type === "double") M.HEAPF64[address >> 3] = native[field.name];
        else M.HEAPU32[address >> 2] = native[field.name];
      }
    });
    const prefix = kind === "altitude" ? [inputs] : [inputs, requested.length];
    const name = kind === "altitude" ? "celestial_altitude_events" : "celestial_observing_windows";
    const records = countThenFill(name, operation, [...prefix, start, end, ...location], "CelestialAltitudeRecord");
    return decodeAltitude(records, requested, null, start, end, kind, operation);
  } finally {
    if (inputs) M._free(inputs);
  }
};

const readPositionRecord = (M, ptr, layoutName) => {
  const fields = LAYOUTS[layoutName].fields;
  const present = readField(M, ptr, fields.find((field) => field.name === "present_fields"));
  return Object.fromEntries(fields.map((field) => [
    field.name,
    field.name === "distance_au" && !(present & CODES.CELESTIAL_PRESENT_DISTANCE) ? null : readField(M, ptr, field),
  ]));
};

const selectedPositions = (cName, operation, targets, jdeTt, layoutName, coordinates) => {
  const M = requireModule(operation);
  if (!Array.isArray(targets)) throw new TypeError("targets must be an array.");
  const count = targets.length;
  if (count === 0) throw new RangeError("targets must not be empty.");
  if (count > Object.keys(CHART_CODES.targets).length) throw new RangeError("Too many selected targets.");
  const selection = Array.from({ length: count }, (_, index) => {
    const target = targets[index];
    return { target, code: enumValue(target, "target", CHART_CODES.targets) };
  });
  if (new Set(selection.map(({ code }) => code)).size !== selection.length) throw new RangeError("Duplicate target.");
  const time = finiteNumber(jdeTt, "jdeTt");
  const inputs = allocate(M, selection.length * 4, operation);
  try {
    M.HEAPU32.set(selection.map(({ code }) => code), inputs >> 2);
    const records = countThenFill(cName, operation, [inputs, selection.length, time], layoutName, readPositionRecord);
    if (records.length !== selection.length) malformed(operation, "position count");
    return Object.freeze(records.map((record, index) => {
      const { target, code } = selection[index];
      const node = !isPhysicalTarget(code);
      const present = CODES.CELESTIAL_PRESENT_LATITUDE | (node ? 0 : CODES.CELESTIAL_PRESENT_DISTANCE);
      const sourceCode = positionSource(code);
      if (record.target_code !== code || record.present_fields !== present || record.source_code !== sourceCode) {
        malformed(operation, "target/presence/source");
      }
      const distanceAu = node ? null : nativeFinite(record.distance_au, operation, "distance_au");
      if (!node && distanceAu <= 0) malformed(operation, "distance_au");
      return Object.freeze({ target, ...coordinates(record, node, operation), distanceAu, sourceCode });
    }));
  } finally {
    M._free(inputs);
  }
};

const eclipticPositions = (targets, jdeTt) => selectedPositions(
  "celestial_positions", "position.ecliptic", targets, jdeTt, "CelestialPositionRecord",
  (record, node, operation) => {
    const longitudeDeg = nativeFinite(record.longitude_deg, operation, "longitude_deg");
    const latitudeDeg = nativeFinite(record.latitude_deg, operation, "latitude_deg");
    if (longitudeDeg < 0 || longitudeDeg >= 360 || latitudeDeg < -90 || latitudeDeg > 90 || (node && latitudeDeg !== 0)) {
      malformed(operation, "ecliptic coordinates");
    }
    return { longitudeDeg, latitudeDeg };
  },
);

const equatorialPositions = (targets, jdeTt) => selectedPositions(
  "celestial_equatorial_positions", "position.equatorial", targets, jdeTt, "CelestialEquatorialPositionRecord",
  (record, _node, operation) => {
    const rightAscensionDeg = nativeFinite(record.right_ascension_deg, operation, "right_ascension_deg");
    const declinationDeg = nativeFinite(record.declination_deg, operation, "declination_deg");
    if (rightAscensionDeg < 0 || rightAscensionDeg >= 360 || declinationDeg < -90 || declinationDeg > 90) {
      malformed(operation, "equatorial coordinates");
    }
    return { rightAscensionDeg, declinationDeg };
  },
);

const LONGITUDE_DIRECTIONS = Object.freeze({
  ...EVENT_DIRECTIONS,
  [CODES.CELESTIAL_EVENT_DIRECTION_TANGENT]: "tangent",
});
const STATION_MOTIONS = Object.freeze({
  [CODES.CELESTIAL_EVENT_MOTION_DIRECT]: "direct",
  [CODES.CELESTIAL_EVENT_MOTION_RETROGRADE]: "retrograde",
});
const eventCode = (code, choices, operation, field) => {
  if (!Object.hasOwn(choices, code)) malformed(operation, field);
  return choices[code];
};

const longitudeRecords = (cName, operation, args, startJdeTt, endJdeTt, layoutName) => {
  const start = finiteNumber(startJdeTt, "startJdeTt");
  const end = finiteNumber(endJdeTt, "endJdeTt");
  const records = countThenFill(cName, operation, [...args, start, end], layoutName);
  let previous = -Infinity;
  for (const record of records) {
    for (const field of LAYOUTS[layoutName].fields) {
      if (field.type === "double") nativeFinite(record[field.name], operation, field.name);
    }
    if (record.jde_tt < start || record.jde_tt >= end || record.jde_tt <= previous) {
      malformed(operation, "event interval/order");
    }
    previous = record.jde_tt;
  }
  return records;
};

const intervalLongitudeCrossings = (target, longitudeDeg, startJdeTt, endJdeTt) => {
  const operation = "events.longitudeCrossings";
  requireModule(operation);
  const code = enumValue(target, "target", CHART_CODES.targets);
  const longitude = finiteNumber(longitudeDeg, "longitudeDeg");
  const records = longitudeRecords("celestial_longitude_events", operation, [code, longitude],
    startJdeTt, endJdeTt, "CelestialLongitudeEventRecord");
  return Object.freeze(records.map((record) => Object.freeze({
    jdeTt: record.jde_tt, longitudeDeg: record.longitude_deg,
    longitudeRateDegPerTtDay: record.longitude_rate_deg_per_tt_day,
    direction: eventCode(record.direction_code, LONGITUDE_DIRECTIONS, operation, "direction"),
  })));
};

const longitudeStations = (target, startJdeTt, endJdeTt) => {
  const operation = "events.longitudeStations";
  requireModule(operation);
  const code = enumValue(target, "target", CHART_CODES.targets);
  const records = longitudeRecords("celestial_longitude_stations", operation, [code],
    startJdeTt, endJdeTt, "CelestialStationEventRecord");
  return Object.freeze(records.map((record) => Object.freeze({
    jdeTt: record.jde_tt, longitudeDeg: record.longitude_deg,
    longitudeRateDegPerTtDay: record.longitude_rate_deg_per_tt_day,
    motionBefore: eventCode(record.motion_before_code, STATION_MOTIONS, operation, "motion_before"),
    motionAfter: eventCode(record.motion_after_code, STATION_MOTIONS, operation, "motion_after"),
  })));
};

const longitudeDifferences = (first, second, differenceDeg, startJdeTt, endJdeTt) => {
  const operation = "events.longitudeDifferences";
  requireModule(operation);
  const firstCode = enumValue(first, "first", CHART_CODES.targets);
  const secondCode = enumValue(second, "second", CHART_CODES.targets);
  const difference = finiteNumber(differenceDeg, "differenceDeg");
  const records = longitudeRecords("celestial_longitude_difference_events", operation, [firstCode, secondCode, difference],
    startJdeTt, endJdeTt, "CelestialLongitudeDifferenceEventRecord");
  return Object.freeze(records.map((record) => {
    if (record.signed_difference_deg <= -180 || record.signed_difference_deg > 180) malformed(operation, "signed difference");
    return Object.freeze({
      jdeTt: record.jde_tt, longitudeADeg: record.longitude_a_deg, longitudeBDeg: record.longitude_b_deg,
      longitudeRateADegPerTtDay: record.longitude_rate_a_deg_per_tt_day,
      longitudeRateBDegPerTtDay: record.longitude_rate_b_deg_per_tt_day,
      signedDifferenceDeg: record.signed_difference_deg,
      direction: eventCode(record.direction_code, LONGITUDE_DIRECTIONS, operation, "direction"),
    });
  }));
};

// NIST SP 330 (2019), Table 8; ERFA v2.0.1 erfam.h, ERFA_DAU, converted to km.
// Retained material boundary (R34): this exact NIST/ERFA AU definition remains under its source terms
// and outside the project MIT grant; the validation wrapper is project-authored.
const DIAMETER_AU_KM = 149597870.7;

const diameterQuery = (target, civil, options) => {
  const operation = "diameter.query";
  requireModule(operation);
  const targets = Object.fromEntries(
    Object.entries(CHART_CODES.targets).filter(([, code]) => isPhysicalTarget(code)),
  );
  const targetCode = enumValue(target, "target", targets);
  const value = nativeCivilDateTime(civil, "civil");
  requiredRecord(options, "options", ["scale"], []);
  const extraKeys = Reflect.ownKeys(options).some((key) => !["scale", "observer", "model"].includes(key));
  const inheritedOption = ["observer", "model"].some((key) => key in options && !Object.hasOwn(options, key));
  if (extraKeys || inheritedOption) throw new TypeError("options requires own scale/observer/model fields only.");
  const scale = enumValue(options.scale, "options.scale", CHART_CODES.scales);
  const modelCode = enumValue(options.model === undefined ? "default" : options.model, "options.model", CHART_CODES.models);
  const site = options.observer === undefined ? null
    : requiredRecord(options.observer, "options.observer", ["latitudeDeg", "longitudeDeg", "elevationM"], []);
  const centre = site === null ? "geocentric" : "topocentric";
  const centreCode = site === null ? CODES.CELESTIAL_DIAMETER_CENTRE_GEOCENTRIC : CODES.CELESTIAL_DIAMETER_CENTRE_TOPOCENTRIC;

  const native = callSret("celestial_apparent_diameter", operation, [
    targetCode, value.year, value.month, value.day, value.fraction, scale, modelCode, centreCode,
    site === null ? 0 : finiteNumber(site.latitudeDeg, "options.observer.latitudeDeg"),
    site === null ? 0 : finiteNumber(site.longitudeDeg, "options.observer.longitudeDeg"),
    site === null ? 0 : finiteNumber(site.elevationM, "options.observer.elevationM"),
  ]);

  if (native.target_code !== targetCode || native.centre_code !== centreCode) malformed(operation, "target/centre");
  const sourceCode = nativeCode(native.source_code, "CELESTIAL_POSITION_SOURCE_", operation, "source_code");
  const radiusDefinitionCode = nativeCode(native.radius_definition_code, "CELESTIAL_RADIUS_DEFINITION_", operation, "radius_definition_code");
  const deltaCode = nativeCode(native.delta_t_identity_code, "CELESTIAL_DELTA_T_MODEL_", operation, "delta_t_identity_code");
  if (modelCode !== CODES.CELESTIAL_DELTA_T_MODEL_DEFAULT && deltaCode !== modelCode) malformed(operation, "Delta T selection");
  if (native.radius_km <= 0 || native.distance_au <= native.radius_km / DIAMETER_AU_KM
    || native.diameter_arcsec <= 0 || native.diameter_arcsec >= 648000) malformed(operation, "radius/distance/diameter");

  return Object.freeze({
    target, centre, sourceCode, radiusDefinitionCode,
    radiusKm: native.radius_km,
    distanceAu: native.distance_au,
    diameterArcsec: native.diameter_arcsec,
    times: Object.freeze({ jdUt1: native.jd_ut1, jdeTt: native.jde_tt }),
    deltaTModel: Object.entries(CHART_CODES.models).find(([name, code]) => name !== "default" && code === deltaCode)[0],
  });
};

const riseSetOptions = (value, keys, name = "options") => {
  requiredRecord(value, name, [], []);
  if (Reflect.ownKeys(value).some((key) => !keys.includes(key))
    || keys.some((key) => key in value && !Object.hasOwn(value, key))) {
    throw new TypeError(`${name} requires own ${keys.join("/")} fields only.`);
  }
  return value;
};

const riseSetSite = (value, keys) => {
  const site = requiredRecord(value, "site", keys, []);
  if (Reflect.ownKeys(site).some((key) => !keys.includes(key))
    || (!keys.includes("elevationM") && "elevationM" in site)) throw new TypeError("Unknown site field.");
  return keys.map((key) => finiteNumber(site[key], `site.${key}`));
};

const riseSetRefraction = (options) => {
  riseSetOptions(options, ["refraction"]);
  const weather = options.refraction === undefined ? { model: "bennett" } : options.refraction;
  requiredRecord(weather, "refraction", ["model"], []);
  riseSetOptions(weather, ["model", "temperatureC", "pressureHpa"], "refraction");
  const code = enumValue(weather.model, "refraction.model", {
    bennett: CODES.CELESTIAL_REFRACTION_BENNETT,
    saemundsson: CODES.CELESTIAL_REFRACTION_SAEMUNDSSON,
  });
  const temperatureC = finiteNumber(weather.temperatureC === undefined ? 15 : weather.temperatureC, "temperatureC");
  const pressureHpa = finiteNumber(weather.pressureHpa === undefined ? 1013.25 : weather.pressureHpa, "pressureHpa");
  return { code, params: Object.freeze({ model: weather.model, temperatureC, pressureHpa }) };
};

const riseSetEvents = (native, operation, target) => {
  const code = CHART_CODES.targets[target];
  if (native.source_code !== physicalSource(code)
    || native.delta_t_identity_code !== CODES.CELESTIAL_DELTA_T_MODEL_ALGO5
    || native.nutation_identity_code !== CODES.CELESTIAL_NUTATION_MODEL_IAU_1980
    || (target !== "sun" && target !== "moon" && native.target_code !== code)) malformed(operation, "target/source/models");
  const rise = CODES.CELESTIAL_PRESENT_RISE;
  const transit = CODES.CELESTIAL_PRESENT_TRANSIT;
  const setting = CODES.CELESTIAL_PRESENT_SET;
  const mask = native.present_fields;
  const polar = {
    [CODES.CELESTIAL_RISE_SET_POLAR_NONE]: "none",
    [CODES.CELESTIAL_RISE_SET_POLAR_DAY]: "day",
    [CODES.CELESTIAL_RISE_SET_POLAR_NIGHT]: "night",
  }[native.polar_code];
  if (mask & ~(rise | transit | setting) || polar === undefined
    || (polar !== "none" && mask & (rise | setting))
    || (target === "sun" && !(mask & transit))) malformed(operation, "presence/topology");
  const event = (field, bit) => {
    if (!(mask & bit) && native[field] !== 0) malformed(operation, `absent ${field}`);
    return mask & bit ? native[field] : null;
  };
  return {
    target, sourceCode: native.source_code, deltaTModel: "algo5", nutationModel: "iau1980", polar,
    riseJdeTt: event("rise_jde_tt", rise),
    transitJdeTt: event("transit_jde_tt", transit),
    setJdeTt: event("set_jde_tt", setting),
  };
};

const solarRiseSet = (dateUt1, location, options = {}) => {
  const operation = "riseSet.solar";
  requireModule(operation);
  const date = nativeGregorianDate(dateUt1, "dateUt1");
  const site = riseSetSite(location, ["latitudeDeg", "longitudeDeg"]);
  riseSetOptions(options, ["h0Deg"]);
  const h0 = finiteNumber(options.h0Deg === undefined ? -50 / 60 : options.h0Deg, "h0Deg");
  const native = callSret("celestial_solar_rise_set", operation, [date.year, date.month, date.day, ...site, h0]);
  const result = riseSetEvents(native, operation, "sun");
  if (native.h0_deg !== h0) malformed(operation, "h0");
  return Object.freeze({ ...result, h0Deg: h0 });
};

const lunarRiseSet = (dateUt1, location, options = {}) => {
  const operation = "riseSet.lunar";
  requireModule(operation);
  const date = nativeGregorianDate(dateUt1, "dateUt1");
  const site = riseSetSite(location, ["latitudeDeg", "longitudeDeg"]);
  const refraction = riseSetRefraction(options);
  const native = callSret("celestial_lunar_rise_set", operation, [
    date.year, date.month, date.day, ...site,
    refraction.code, refraction.params.temperatureC, refraction.params.pressureHpa,
  ]);
  const result = riseSetEvents(native, operation, "moon");
  if (native.refraction_code !== refraction.code || native.temperature_c !== refraction.params.temperatureC
    || native.pressure_hpa !== refraction.params.pressureHpa) malformed(operation, "atmosphere");
  return Object.freeze({ ...result, refraction: refraction.params });
};

const planetRiseSet = (target, dateUt1, observer, options = {}) => {
  const operation = "riseSet.planet";
  requireModule(operation);
  const date = nativeGregorianDate(dateUt1, "dateUt1");
  const site = riseSetSite(observer, ["latitudeDeg", "longitudeDeg", "elevationM"]);
  const code = enumValue(target, "target", CHART_CODES.targets);
  if (code < CHART_CODES.targets.mercury || code > CHART_CODES.targets.pluto) {
    throw new RangeError("riseSet.planet requires Mercury through Pluto.");
  }
  riseSetOptions(options, ["h0Deg"]);
  const h0 = finiteNumber(options.h0Deg === undefined ? -34 / 60 : options.h0Deg, "h0Deg");
  const native = callSret("celestial_planet_rise_set", operation, [code, date.year, date.month, date.day, ...site, h0]);
  const result = riseSetEvents(native, operation, target);
  if (native.h0_deg !== h0) malformed(operation, "h0");
  return Object.freeze({ ...result, h0Deg: h0 });
};

export const diameter = Object.freeze({ query: diameterQuery });
export const time = Object.freeze({ ut1ToJd, ut1ToJde, jdeToUt1, utcToJde, jdeToUtc, localApparentSiderealTime, deltaT });
export const sun = Object.freeze({
  apparentGeocentricCoordinate: sunApparentGeocentricCoordinate,
  longitudeCrossings,
  equationOfTime,
  apparentSolarTime,
});
export const moon = Object.freeze({
  apparentGeocentricCoordinate: moonApparentGeocentricCoordinate,
  illumination,
  brightLimbPositionAngle,
  phaseMoments,
  newMoonsAfter,
  newMoonsInYear,
});
export const jieqi = Object.freeze({ moment: jieqiMoment, name: jieqiName });
export const lunar = Object.freeze({ supportedYearRange, yearInfo, fromGregorian, toGregorian });
export const chart = Object.freeze({ snapshot });
export const position = Object.freeze({ ecliptic: eclipticPositions, equatorial: equatorialPositions });
export const events = Object.freeze({
  longitudeCrossings: intervalLongitudeCrossings,
  longitudeStations,
  longitudeDifferences,
});
export const riseSet = Object.freeze({
  solar: solarRiseSet,
  lunar: lunarRiseSet,
  planet: planetRiseSet,
});

export const observer = Object.freeze({
  position: observerPosition,
  altitudeEvents: (condition, startJdeTt, endJdeTt, site) => altitudeQuery("altitude", site, condition, startJdeTt, endJdeTt),
  upperTransits: (target, startJdeTt, endJdeTt, site) => altitudeQuery("transits", site, target, startJdeTt, endJdeTt),
  observingWindows: (conditions, startJdeTt, endJdeTt, site) => altitudeQuery("windows", site, conditions, startJdeTt, endJdeTt),
});
