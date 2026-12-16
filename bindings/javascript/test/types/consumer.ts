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

import * as celestial from "@0xf3cd/celestial";
import type {
  CivilDateTime,
  CivilDateTimeResult,
  DeltaTModel,
  GregorianDate,
  Jieqi,
  JieqiMoment,
  LunarAlgorithm,
  LunarDate,
  MoonPhase,
} from "@0xf3cd/celestial";
// @ts-expect-error CivilDate was renamed, without an alias
import type { CivilDate } from "@0xf3cd/celestial";
// @ts-expect-error Logging controls were removed.
import type { LogVerbosity } from "@0xf3cd/celestial";

const phase: MoonPhase = "full";
const deltaTModel: DeltaTModel = "algo5";
const lunarAlgorithm: LunarAlgorithm = "algo3";
const civil: CivilDateTime = { year: 2024, month: 6, day: 1, fraction: 0.5 };
const disk: celestial.ApparentDiameter = celestial.diameter.query("moon", civil, { scale: "utc" });
const diskCentre: "geocentric" | "topocentric" = disk.centre;
void diskCentre;
// @ts-expect-error Disk results are immutable.
disk.diameterArcsec = 0;
// @ts-expect-error Lunar nodes have no disk.
celestial.diameter.query("meanAscending", civil, { scale: "utc" });
// @ts-expect-error Explicit time scale is required.
celestial.diameter.query("moon", civil, {});
const observed: celestial.TopocentricPosition = celestial.observer.position("moon", civil, {
  scale: "utc", observer: { latitudeDeg: 33, longitudeDeg: -116, elevationM: 1706 },
  refraction: { model: "bennett" },
});
const optionalAzimuth: number | null = observed.azimuthDeg;
const optionalRa: number | null = observed.rightAscensionDeg;
const site: celestial.Observer = { latitudeDeg: 0, longitudeDeg: -77, elevationM: 0 };
const selectedTargets = ["sun", "trueAscending"] as const;
const selected: readonly celestial.Position[] = celestial.position.ecliptic(selectedTargets, 2451545);
const equatorial: readonly celestial.EquatorialPosition[] = celestial.position.equatorial(selectedTargets, 2451545);
const crossingEvents: readonly celestial.LongitudeEvent[] = celestial.events.longitudeCrossings("mars", 360, 2451545, 2451555);
const stationEvents: readonly celestial.StationEvent[] = celestial.events.longitudeStations("mercury", 2451545, 2451555);
const differenceEvents: readonly celestial.LongitudeDifferenceEvent[] = celestial.events.longitudeDifferences("moon", "sun", -60, 2451545, 2451555);
const stationMotion: celestial.StationMotion = stationEvents[0].motionAfter;
const eventDirection: celestial.EventDirection = crossingEvents[0].direction;
const selectedDistance: number | null = equatorial[0].distanceAu;
void [stationMotion, eventDirection, selectedDistance, differenceEvents];
// @ts-expect-error Position results have no instantaneous longitude rate.
const selectedRate: number = selected[0].longitudeRateDegPerTtDay;
// @ts-expect-error The selection is an array, not one target.
celestial.position.ecliptic("sun", 2451545);
// @ts-expect-error Civil timestamps are not JDE(TT) instants.
celestial.position.equatorial(["sun"], civil);
// @ts-expect-error Target spelling is checked statically.
celestial.events.longitudeStations("earth", 2451545, 2451555);
// @ts-expect-error Directed difference requires an explicit second target.
celestial.events.longitudeDifferences("moon", 60, 2451545, 2451555);
// @ts-expect-error Selected position records are frozen.
selected[0].longitudeDeg = 0;
// @ts-expect-error Selected position arrays are frozen.
selected.push(selected[0]);
// @ts-expect-error Event records are frozen.
crossingEvents[0].direction = "increasing";
// @ts-expect-error Node distance can be absent.
const mandatoryDistance: number = selected[1].distanceAu;
void [selectedRate, mandatoryDistance];
const dayUt1 = { year: 2025, month: 1, day: 1 };
const dailyLocation = { latitudeDeg: 0, longitudeDeg: -77 };
const solarDaily: celestial.SolarRiseSet = celestial.riseSet.solar(dayUt1, dailyLocation, { h0Deg: -6 });
const lunarDaily: celestial.LunarRiseSet = celestial.riseSet.lunar(dayUt1, dailyLocation);
const planetDaily: celestial.PlanetRiseSet = celestial.riseSet.planet("mars", dayUt1, site);
const solarTransit: number = solarDaily.transitJdeTt;
const lunarTransit: number | null = lunarDaily.transitJdeTt;
const polar: celestial.Polar = planetDaily.polar;
void [solarTransit, lunarTransit, polar];
// @ts-expect-error Lunar transits can be absent.
const mandatoryLunarTransit: number = lunarDaily.transitJdeTt;
// @ts-expect-error Sun is not a planet query target.
celestial.riseSet.planet("sun", dayUt1, site);
// @ts-expect-error Solar queries accept an altitude, not weather.
celestial.riseSet.solar(dayUt1, dailyLocation, { refraction: { model: "bennett" } });
// @ts-expect-error Lunar queries derive their own altitude convention.
celestial.riseSet.lunar(dayUt1, dailyLocation, { h0Deg: 0 });
// @ts-expect-error Geocentric solar/lunar queries do not consume observer elevation.
celestial.riseSet.lunar(dayUt1, site);
// @ts-expect-error Returned atmosphere is immutable.
lunarDaily.refraction.pressureHpa = 1000;
void mandatoryLunarTransit;
const condition: celestial.AltitudeCondition = { target: "sun", level: { kind: "geometric", altitudeDeg: 0 }, sense: "above" };
const altitudeEvents: celestial.AltitudeEvents = celestial.observer.altitudeEvents(condition, 2451545, 2451546, site);
const altitudeDirection: celestial.EventDirection = altitudeEvents.events[0].direction;
const altitudeWindows: celestial.ObservingWindows = celestial.observer.observingWindows([condition], 2451545, 2451546, site);
const transits: readonly celestial.UpperTransit[] = celestial.observer.upperTransits("mars", 2451545, 2451546, site);
celestial.observer.altitudeEvents({ ...condition, level: {
  kind: "refracted", altitudeDeg: 10, refraction: { model: "bennett" },
} }, 2451545, 2451546, site);
void [altitudeDirection, altitudeWindows, transits];
// @ts-expect-error A geometric level has no weather.
const mixedLevel: celestial.GeometricLevel = { kind: "geometric", altitudeDeg: 0, refraction: { model: "bennett" } };
// @ts-expect-error Refracted levels require weather and a model.
const missingWeather: celestial.RefractedLevel = { kind: "refracted", altitudeDeg: 10 };
// @ts-expect-error Single-condition queries do not accept condition arrays.
celestial.observer.altitudeEvents([condition], 2451545, 2451546, site);
// @ts-expect-error Transit queries take a physical target, not a condition.
celestial.observer.upperTransits(condition, 2451545, 2451546, site);
// @ts-expect-error Window queries take condition arrays.
celestial.observer.observingWindows(condition, 2451545, 2451546, site);
// @ts-expect-error Mathematical nodes are not physical transit targets.
celestial.observer.upperTransits("meanAscending", 2451545, 2451546, site);
// @ts-expect-error Result states are immutable.
altitudeEvents.condition.initiallySatisfied = false;
// @ts-expect-error Companion collections are immutable.
altitudeWindows.events.push(altitudeEvents.events[0]);
void [mixedLevel, missingWeather];
void [optionalAzimuth, optionalRa];
// @ts-expect-error Observer results are immutable.
observed.altitudeDeg = 0;
// @ts-expect-error Observer time records are immutable.
observed.times.jdeTt = 0;
// @ts-expect-error Mathematical nodes have no physical topocentric distance.
celestial.observer.position("meanAscending", civil, { scale: "utc", observer: { latitudeDeg: 0, longitudeDeg: 0, elevationM: 0 } });
// @ts-expect-error Ellipsoidal height is explicit in metres.
celestial.observer.position("sun", civil, { scale: "utc", observer: { latitudeDeg: 0, longitudeDeg: 0 } });
// @ts-expect-error Apparent altitude can be absent.
const requiredApparent: number = observed.apparentAltitudeDeg;
void requiredApparent;
const chartOptions: celestial.ChartSnapshotOptions = {
  scale: "utc", location: { latitudeDeg: 51.5, longitudeDeg: 0 }, system: "placidus", model: undefined,
};
const snapshot: celestial.ChartSnapshot = celestial.chart.snapshot(civil, chartOptions);
const target: celestial.ChartTarget = snapshot.bodies[0].target;
const distance: number | null = snapshot.bodies[0].distanceAu;
const rate: number = snapshot.bodies[0].longitudeRateDegPerTtDay;
const times: celestial.ChartTimes = snapshot.times;
const cusps: number[] = snapshot.houses.cuspsDeg;
void [target, distance, rate, times.jdUt1, times.jdeTt, cusps];
celestial.chart.snapshot(civil, { ...chartOptions, model: "algo1", scale: "ut1", system: "wholeSign" });
// @ts-expect-error Civil scale is explicit.
celestial.chart.snapshot(civil, { location: chartOptions.location, system: "equal" });
// @ts-expect-error No timestamp conversion.
celestial.chart.snapshot(new Date(), chartOptions);
// @ts-expect-error Unknown model.
celestial.chart.snapshot(civil, { ...chartOptions, model: "algo6" });
// @ts-expect-error Numeric C codes are not public JS selectors.
celestial.chart.snapshot(civil, { ...chartOptions, system: 2 });
// @ts-expect-error Unknown option keys are rejected.
celestial.chart.snapshot(civil, { ...chartOptions, modle: "algo1" });
// @ts-expect-error Missing longitude.
celestial.chart.snapshot(civil, { ...chartOptions, location: { latitudeDeg: 0 } });
// @ts-expect-error Node distance can be absent.
const nodeDistance: number = snapshot.bodies[10].distanceAu;
void nodeDistance;
const gregorian: GregorianDate = { year: 2024, month: 2, day: 10 };
const lunar: LunarDate = { year: 2024, month: 1, day: 1, isLeap: false };
const jieqiValues: readonly [
  0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20, 21, 22, 23,
] = [
  celestial.Jieqi.LICHUN,
  celestial.Jieqi.YUSHUI,
  celestial.Jieqi.JINGZHE,
  celestial.Jieqi.CHUNFEN,
  celestial.Jieqi.QINGMING,
  celestial.Jieqi.GUYU,
  celestial.Jieqi.LIXIA,
  celestial.Jieqi.XIAOMAN,
  celestial.Jieqi.MANGZHONG,
  celestial.Jieqi.XIAZHI,
  celestial.Jieqi.XIAOSHU,
  celestial.Jieqi.DASHU,
  celestial.Jieqi.LIQIU,
  celestial.Jieqi.CHUSHU,
  celestial.Jieqi.BAILU,
  celestial.Jieqi.QIUFEN,
  celestial.Jieqi.HANLU,
  celestial.Jieqi.SHUANGJIANG,
  celestial.Jieqi.LIDONG,
  celestial.Jieqi.XIAOXUE,
  celestial.Jieqi.DAXUE,
  celestial.Jieqi.DONGZHI,
  celestial.Jieqi.XIAOHAN,
  celestial.Jieqi.DAHAN,
];
const jieqiKinds: readonly Jieqi[] = jieqiValues;
const constructedError = new celestial.CelestialError("consumer", "consumer failure", false);
constructedError.operation;
constructedError.recorded;

const initialization: Promise<void> = celestial.init();
await initialization;
// @ts-expect-error Logging controls were removed.
celestial.config;
// @ts-expect-error Raw native position queries are not a public JavaScript API.
celestial.positions;
// @ts-expect-error Raw native equatorial queries are not a public JavaScript API.
celestial.equatorialPositions;
// @ts-expect-error Raw native capabilities are not a public JavaScript API.
celestial.capabilities;
celestial.time.ut1ToJd({ year: 2000, month: 1, day: 1, fraction: 0.5 });
celestial.time.ut1ToJde({ year: 2000, month: 1, day: 1, fraction: 0.5 });
const ut1 = celestial.time.jdeToUt1(2451545.0);
const jdeTt: number = celestial.time.utcToJde(civil);
const utc: CivilDateTimeResult = celestial.time.jdeToUtc(jdeTt);
celestial.time.utcToJde(utc);
// @ts-expect-error UTC conversion requires civil fields, not a timestamp.
celestial.time.utcToJde(new Date());
// @ts-expect-error JDE is a number.
celestial.time.jdeToUtc(civil);
celestial.time.localApparentSiderealTime(2451545.0, 0);
celestial.time.deltaT(2024.5, deltaTModel);
const sunCoordinate = celestial.sun.apparentGeocentricCoordinate(2451545.0);
const sunDistance: number = sunCoordinate.distanceAu;
// @ts-expect-error Sun uses the same distanceAu spelling as chart bodies.
sunCoordinate.radiusAu;
void sunDistance;
celestial.sun.longitudeCrossings(2024, 0);
celestial.sun.equationOfTime(2451545.0);
const solarTime = celestial.sun.apparentSolarTime(civil, 116.4);
celestial.moon.apparentGeocentricCoordinate(2451545.0);
celestial.moon.illumination(2451545.0);
celestial.moon.brightLimbPositionAngle(2451545.0);
celestial.moon.phaseMoments(2024, phase);
celestial.moon.newMoonsAfter(2451545.0, 2);
celestial.moon.newMoonsInYear(2024);
const lichun = celestial.jieqi.moment(2024, celestial.Jieqi.LICHUN);
const jieqiIndex: (typeof jieqiValues)[number] = lichun.jieqi;
const moment: JieqiMoment = lichun;
celestial.jieqi.name(lichun.jieqi);
for (const kind of jieqiKinds) {
  celestial.jieqi.moment(2024, kind);
  celestial.jieqi.name(kind);
}
celestial.jieqi.name(23);
celestial.lunar.supportedYearRange(lunarAlgorithm);
const yearInfo = celestial.lunar.yearInfo(lunarAlgorithm, 2024);
const lunarDate = celestial.lunar.fromGregorian(lunarAlgorithm, gregorian);
const gregorianDate = celestial.lunar.toGregorian(lunarAlgorithm, lunar);

const civilOutputs: CivilDateTimeResult[] = [ut1, solarTime, lichun.momentUt1];
for (const output of civilOutputs) {
  const input: CivilDateTime = output;
  const clock: [number, number, number] = [output.hour, output.minute, output.second];
}
celestial.time.ut1ToJd(ut1);
celestial.time.ut1ToJd(lichun.momentUt1);
celestial.time.ut1ToJde(lichun.momentUt1);
celestial.lunar.fromGregorian(lunarAlgorithm, yearInfo.firstDay);
celestial.lunar.fromGregorian(lunarAlgorithm, gregorianDate);
celestial.lunar.toGregorian(lunarAlgorithm, lunarDate);

celestial.lunar.fromGregorian(lunarAlgorithm, Object.assign(new Date(0), gregorian));
celestial.lunar.toGregorian(lunarAlgorithm, Object.assign(new Date(0), lunar));
celestial.time.ut1ToJd(Object.assign(new Date(0), civil));
celestial.time.ut1ToJde(Object.assign(new Date(0), civil));
celestial.sun.apparentSolarTime(Object.assign(new Date(0), civil), 0);

// @ts-expect-error GregorianDate is not a civil moment
const gregorianAsCivil: CivilDateTime = gregorian;
// @ts-expect-error GregorianDate is not a lunar date
const gregorianAsLunar: LunarDate = gregorian;
// @ts-expect-error CivilDateTime is not a Gregorian date label
const civilAsGregorian: GregorianDate = civil;
// @ts-expect-error CivilDateTime is not a lunar date
const civilAsLunar: LunarDate = civil;
// @ts-expect-error LunarDate is not a Gregorian date label
const lunarAsGregorian: GregorianDate = lunar;
// @ts-expect-error LunarDate is not a civil moment
const lunarAsCivil: CivilDateTime = lunar;
// @ts-expect-error Gregorian dates exclude even an undefined fraction property
const undefinedFraction: GregorianDate = { ...gregorian, fraction: undefined };
// @ts-expect-error Gregorian dates exclude even an undefined isLeap property
const undefinedGregorianLeap: GregorianDate = { ...gregorian, isLeap: undefined };
// @ts-expect-error civil moments exclude even an undefined isLeap property
const undefinedCivilLeap: CivilDateTime = { ...civil, isLeap: undefined };
// @ts-expect-error lunar dates exclude even an undefined fraction property
const undefinedLunarFraction: LunarDate = { ...lunar, fraction: undefined };
// @ts-expect-error result clock fields are required, but input clock fields are not
const inputAsResult: CivilDateTimeResult = civil;

// @ts-expect-error civil results cannot be silently reduced to date labels
celestial.lunar.fromGregorian(lunarAlgorithm, ut1);
// @ts-expect-error a Jieqi moment is UT1, not a Gregorian date label
celestial.lunar.fromGregorian(lunarAlgorithm, lichun.momentUt1);
// @ts-expect-error lunar outputs cannot be treated as Gregorian dates
celestial.lunar.fromGregorian(lunarAlgorithm, lunarDate);
// @ts-expect-error a Gregorian date has no civil fraction
celestial.time.ut1ToJd(gregorianDate);
// @ts-expect-error a lunar date is not a civil moment
celestial.time.ut1ToJde(lunarDate);
// @ts-expect-error a civil moment is not a lunar date
celestial.lunar.toGregorian(lunarAlgorithm, civil);

// @ts-expect-error Jieqi moments have no flat index
lichun.index;
// @ts-expect-error Jieqi moments have no flat year
lichun.year;
// @ts-expect-error Jieqi moments have no flat month
lichun.month;
// @ts-expect-error Jieqi moments have no flat day
lichun.day;
// @ts-expect-error Jieqi moments have no flat fraction
lichun.fraction;
// @ts-expect-error select momentUt1 explicitly
celestial.time.ut1ToJd(lichun);
// @ts-expect-error singular coordinate method only
celestial.sun.apparentGeocentricCoordinates(2451545.0);
// @ts-expect-error singular coordinate method only
celestial.moon.apparentGeocentricCoordinates(2451545.0);
// @ts-expect-error Jieqi constants are readonly
celestial.Jieqi.LICHUN = 0;
// @ts-expect-error no reverse enum lookup
celestial.Jieqi[0];
// @ts-expect-error Jieqi is the literal 0-through-23 union
const invalidJieqi: Jieqi = 24;
// @ts-expect-error Jieqi indices are non-negative
celestial.jieqi.name(-1);
// @ts-expect-error Jieqi indices end at 23
celestial.jieqi.moment(2024, 24);
const generalNumber: number = 0;
// @ts-expect-error callers must narrow a general number to Jieqi
celestial.jieqi.name(generalNumber);
// @ts-expect-error callers must narrow a general number to Jieqi
celestial.jieqi.moment(2024, generalNumber);

// @ts-expect-error no numeric phase entry
celestial.moon.phaseMoments(2024, 0);
// @ts-expect-error no runtime enum-object shape
celestial.time.deltaT(2024, { algo: "algo5" });
// @ts-expect-error the root entry does not treat Date as UT1
celestial.time.ut1ToJd(new Date());
// @ts-expect-error the root entry does not treat Date as UT1
celestial.time.ut1ToJde(new Date());
// @ts-expect-error the root entry requires explicit civil UTC fields
celestial.sun.apparentSolarTime(new Date(), 0);
// @ts-expect-error Date is not a Gregorian calendar-date label
celestial.lunar.fromGregorian(lunarAlgorithm, new Date());
// @ts-expect-error Date is not a lunar date
celestial.lunar.toGregorian(lunarAlgorithm, new Date());
// @ts-expect-error no solarTerms alias
celestial.solarTerms.moment(2024, 0);
// @ts-expect-error LunarDate requires isLeap
celestial.lunar.toGregorian("algo1", { year: 2024, month: 1, day: 1 });
