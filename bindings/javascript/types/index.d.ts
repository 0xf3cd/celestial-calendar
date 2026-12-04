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

export type MoonPhase = "new" | "firstQuarter" | "full" | "lastQuarter";
export type DeltaTModel = "default" | "algo1" | "algo2" | "algo3" | "algo4" | "algo5";
export type LunarAlgorithm = "algo1" | "algo2" | "algo3";
export type CivilScale = "utc" | "ut1";
export type HouseSystem = "equal" | "wholeSign" | "placidus";
export type ChartTarget =
  | "sun" | "moon" | "mercury" | "venus" | "mars" | "jupiter" | "saturn"
  | "uranus" | "neptune" | "pluto"
  | "meanAscending" | "meanDescending" | "trueAscending" | "trueDescending";

/** The frozen 24-term Jieqi object, indexed from Lichun. */
export const Jieqi: Readonly<{
  LICHUN: 0;
  YUSHUI: 1;
  JINGZHE: 2;
  CHUNFEN: 3;
  QINGMING: 4;
  GUYU: 5;
  LIXIA: 6;
  XIAOMAN: 7;
  MANGZHONG: 8;
  XIAZHI: 9;
  XIAOSHU: 10;
  DASHU: 11;
  LIQIU: 12;
  CHUSHU: 13;
  BAILU: 14;
  QIUFEN: 15;
  HANLU: 16;
  SHUANGJIANG: 17;
  LIDONG: 18;
  XIAOXUE: 19;
  DAXUE: 20;
  DONGZHI: 21;
  XIAOHAN: 22;
  DAHAN: 23;
}>;

export type Jieqi = (typeof Jieqi)[keyof typeof Jieqi];

/**
 * A Gregorian calendar-date label, not an instant.
 * Native results use astronomical years in [-32767, 32767], with 0 denoting 1 BCE.
 * Input-year admission depends on the operation; /date bridges require civil years in [1, 32767].
 * Runtime record inputs read explicit own fields, without converting Date timestamps.
 * Unrelated extra fields are allowed, but date-kind tags are not.
 */
export interface GregorianDate {
  year: number;
  month: number;
  day: number;
  fraction?: never;
  isLeap?: never;
}

/**
 * Civil fields on the time scale named by the operation. No automatic Date conversion.
 * Input-year admission depends on the operation; native results use GregorianDate's astronomical-year range.
 */
export interface CivilDateTime {
  year: number;
  month: number;
  day: number;
  /** Fraction of the day in [0, 1). */
  fraction: number;
  isLeap?: never;
}

/** Derived clock fields accompany the day fraction; inputs continue to use fraction, not the clock fields. */
export interface CivilDateTimeResult extends CivilDateTime {
  /** Integer hour in [0, 23]. */
  hour: number;
  /** Integer minute in [0, 59]. */
  minute: number;
  /** Seconds in [0, 60), retaining the fractional-second remainder, not rounded to milliseconds. */
  second: number;
}

export interface EclipticCoordinateAu {
  longitudeDeg: number;
  latitudeDeg: number;
  distanceAu: number;
}

export interface EclipticCoordinateKm {
  longitudeDeg: number;
  latitudeDeg: number;
  distanceKm: number;
}

export interface MoonIllumination {
  /** Illuminated fraction in [0, 1]. */
  fraction: number;
  /** Apparent ecliptic longitude difference Moon - Sun, in degrees. */
  elongationDeg: number;
}

export interface JieqiMoment {
  jieqi: Jieqi;
  /** UT1, not an east-eight wall clock; the east-eight display date can differ. */
  momentUt1: CivilDateTimeResult;
}

export interface LunarYearRange {
  start: number;
  end: number;
}

export interface LunarYearInfo {
  /** Gregorian date label on the selected lunar algorithm's basis. */
  firstDay: GregorianDate;
  /** Traditional month number, or null for a common year. */
  leapMonth: number | null;
  /** Month lengths in calendar order; a leap month follows its ordinary namesake. */
  monthLengths: number[];
}

/** A lunar calendar-date label; month is the traditional number in [1, 12]. */
export interface LunarDate {
  year: number;
  month: number;
  day: number;
  isLeap: boolean;
  fraction?: never;
}

export interface GeoLocation {
  /** Finite, north-positive degrees in (-90, 90). */
  latitudeDeg: number;
  /** Finite, east-positive degrees in [-180, 180]. */
  longitudeDeg: number;
}

export interface ChartTimes {
  jdUt1: number;
  jdeTt: number;
}

export interface BodyState {
  target: ChartTarget;
  longitudeDeg: number;
  latitudeDeg: number;
  /** AU for all bodies, including Moon; null for nodes. */
  distanceAu: number | null;
  /** Instantaneous rate; negative means the longitude is decreasing at that instant. */
  longitudeRateDegPerTtDay: number;
}

/** Apparent geocentric position in the true ecliptic of date; angles in degrees. */
export interface Position {
  readonly target: ChartTarget;
  readonly longitudeDeg: number;
  readonly latitudeDeg: number;
  /** AU for physical bodies; null for mathematical nodes. */
  readonly distanceAu: number | null;
  /** Existing C position-source code identifying the provider, not an accuracy bound. */
  readonly sourceCode: number;
}

/** Apparent geocentric equatorial position of date; angles in degrees. */
export interface EquatorialPosition {
  readonly target: ChartTarget;
  readonly rightAscensionDeg: number;
  readonly declinationDeg: number;
  readonly distanceAu: number | null;
  /** Existing C position-source code identifying the provider, not an accuracy bound. */
  readonly sourceCode: number;
}

export const position: Readonly<{
  /**
   * Frozen copies in caller order at one JDE(TT); longitude in [0,360).
   * Each selected provider's position domain applies, without the chart's joint window.
   * These queries do not calculate houses, convert civil time or sample longitude rates.
   * @throws {TypeError} For non-array selections, non-string targets or nonnumeric times.
   * @throws {RangeError} For empty/duplicate/unknown selections, nonfinite times or native input rejection.
   * @throws {CelestialError} Before init, for allocation/evaluation failures or malformed native success.
   */
  ecliptic(targets: readonly ChartTarget[], jdeTt: number): readonly Position[];
  /** Same selection, time, ownership and errors as ecliptic; right ascension in [0,360). */
  equatorial(targets: readonly ChartTarget[], jdeTt: number): readonly EquatorialPosition[];
}>;

export type StationMotion = "direct" | "retrograde";

/**
 * longitudeDeg is the native longitude in degrees, not wrapped into [0,360).
 * longitudeRateDegPerTtDay is the native rate in degrees per TT day.
 */
export interface LongitudeEvent {
  readonly jdeTt: number;
  readonly longitudeDeg: number;
  readonly longitudeRateDegPerTtDay: number;
  readonly direction: EventDirection;
}

/**
 * longitudeRateDegPerTtDay is the rate used by the search and is not guaranteed to be zero at a station.
 * See the [longitude-event guide](https://github.com/0xf3cd/celestial-calendar/blob/main/docs/EPHEMERIS_EVENTS.md).
 */
export interface StationEvent {
  readonly jdeTt: number;
  readonly longitudeDeg: number;
  readonly longitudeRateDegPerTtDay: number;
  readonly motionBefore: StationMotion;
  readonly motionAfter: StationMotion;
}

/** Directed first-minus-second difference in (-180,180]; both component longitudes stay raw. */
export interface LongitudeDifferenceEvent {
  readonly jdeTt: number;
  readonly longitudeADeg: number;
  readonly longitudeBDeg: number;
  readonly longitudeRateADegPerTtDay: number;
  readonly longitudeRateBDegPerTtDay: number;
  readonly signedDifferenceDeg: number;
  readonly direction: EventDirection;
}

/**
 * Geocentric longitude searches on [startJdeTt,endJdeTt), returning frozen copies in time order.
 * Native target domains, span and work limits apply; valid empty results are frozen empty arrays.
 * These are distinct from observer.altitudeEvents local centre-altitude crossings and apparent-disk contacts.
 * @throws {TypeError} For non-string targets or nonnumeric arguments.
 * @throws {RangeError} For unknown targets, nonfinite inputs, invalid intervals or native domain/selection rejection.
 * @throws {CelestialError} Before init, for resource/evaluation failures or malformed native success.
 */
export const events: Readonly<{
  /** Includes exact numerical tangent contacts; any finite longitude is accepted modulo whole turns by native code. */
  longitudeCrossings(target: ChartTarget, longitudeDeg: number, startJdeTt: number, endJdeTt: number): readonly LongitudeEvent[];
  longitudeStations(target: ChartTarget, startJdeTt: number, endJdeTt: number): readonly StationEvent[];
  /**
   * A target paired with itself is rejected.
   * A difference satisfied throughout the interval is rejected.
   * A difference this pair can never reach returns an empty array.
   */
  longitudeDifferences(first: ChartTarget, second: ChartTarget, differenceDeg: number, startJdeTt: number, endJdeTt: number): readonly LongitudeDifferenceEvent[];
}>;

export interface ChartHouses {
  ascendantDeg: number;
  midheavenDeg: number;
  descendantDeg: number;
  imumCoeliDeg: number;
  /** Twelve longitudes in [0, 360) degrees, in house order. */
  cuspsDeg: number[];
}

/** Fresh owned values, independent of later calls and WASM memory growth. */
export interface ChartSnapshot {
  times: ChartTimes;
  /** Fourteen targets in ChartTarget declaration order. */
  bodies: BodyState[];
  houses: ChartHouses;
}

/** Only these four own keys are accepted; inherited model is rejected. Location fields must also be own. */
export interface ChartSnapshotOptions {
  scale: CivilScale;
  location: GeoLocation;
  system: HouseSystem;
  /** Omitted or own undefined selects Algo5. */
  model?: DeltaTModel | undefined;
}

/** A fixed WGS84 geodetic site. elevationM is ellipsoidal height, not geoid height. */
export interface Observer {
  latitudeDeg: number;
  longitudeDeg: number;
  elevationM: number;
}

export interface RefractionOptions {
  model: "bennett" | "saemundsson";
  /** Default 15 C. Position/altitude support [-90,60]; lunar rise/set requires > -273. */
  temperatureC?: number | undefined;
  /** Default 1013.25 hPa. Position/altitude support [300,1100]; lunar rise/set requires positive pressure. */
  pressureHpa?: number | undefined;
}

export type PhysicalTarget = Exclude<ChartTarget, "meanAscending" | "meanDescending" | "trueAscending" | "trueDescending">;

export interface DiameterOptions {
  scale: CivilScale;
  observer?: Observer;
  model?: DeltaTModel;
}

/** Full spherical disk; solar nominal, lunar mean, planetary equatorial radii. Saturn excludes rings. */
export interface ApparentDiameter {
  readonly target: PhysicalTarget;
  readonly centre: "geocentric" | "topocentric";
  readonly sourceCode: number;
  /** 1: IAU 2015 solar nominal; 2: JPL SSD satellite mean; 3: JPL SSD planet equatorial radius. */
  readonly radiusDefinitionCode: number;
  readonly radiusKm: number;
  readonly distanceAu: number;
  readonly diameterArcsec: number;
  readonly times: Readonly<{ jdUt1: number; jdeTt: number }>;
  readonly deltaTModel: Exclude<DeltaTModel, "default">;
}

export const diameter: Readonly<{
  /**
   * Frozen full disk in arcseconds using existing provider distance and optional WGS84 observer translation.
   * Provider and Delta T guards apply without a chart/rate window; no new observer light-time solve.
   * @throws {TypeError} For wrong types, missing own scale, inherited options or unknown option keys.
   * @throws {RangeError} For malformed input, provider rejection or a resolved inside-target observer.
   * @throws {CelestialError} Before init, for failed evaluation or malformed native success.
   */
  query(target: PhysicalTarget, civil: CivilDateTime, options: DiameterOptions): ApparentDiameter;
}>;

export interface ObserverPositionOptions {
  scale: CivilScale;
  observer: Observer;
  model?: DeltaTModel | undefined;
  /** Omitted or undefined disables refraction. */
  refraction?: RefractionOptions | undefined;
}

/** Centre direction in fixed IAU1980 axes; distance is observer-to-body AU. */
export interface TopocentricPosition {
  readonly target: PhysicalTarget;
  /** Resolved CELESTIAL_POSITION_SOURCE_* integer identity. */
  readonly sourceCode: number;
  readonly deltaTModel: Exclude<DeltaTModel, "default">;
  readonly times: Readonly<ChartTimes>;
  /** Null when the equatorial projection is unresolved. */
  readonly rightAscensionDeg: number | null;
  readonly declinationDeg: number;
  readonly distanceAu: number;
  readonly altitudeDeg: number;
  /** North-zero/east-positive; null at exact geographic poles or unresolved horizontal projection. */
  readonly azimuthDeg: number | null;
  /** Separate refraction result; null if disabled or outside the model's supported altitude. */
  readonly apparentAltitudeDeg: number | null;
}

export interface GeometricLevel {
  readonly kind: "geometric";
  /** Geometric centre altitude, strictly inside (-90,90) degrees. */
  readonly altitudeDeg: number;
  readonly refraction?: never;
}

export interface RefractedLevel {
  readonly kind: "refracted";
  /** Apparent centre altitude, in degrees. */
  readonly altitudeDeg: number;
  readonly refraction: Readonly<RefractionOptions>;
}

export type AltitudeSense = "above" | "below";
export type EventDirection = "increasing" | "decreasing" | "tangent";

export interface AltitudeCondition {
  readonly target: PhysicalTarget;
  readonly level: GeometricLevel | RefractedLevel;
  readonly sense: AltitudeSense;
}

export interface AltitudeConditionState {
  readonly condition: AltitudeCondition;
  readonly sourceCode: number;
  readonly deltaTModel: Exclude<DeltaTModel, "default">;
  readonly geometricLevelDeg: number;
  /** Truth at the inclusive start, after any crossing exactly at start. */
  readonly initiallySatisfied: boolean;
}

export interface AltitudeEvent {
  readonly jdeTt: number;
  readonly conditionIndex: number;
  readonly direction: EventDirection;
}

export interface AltitudeEvents {
  readonly condition: AltitudeConditionState;
  readonly events: readonly AltitudeEvent[];
}

export interface ObservingWindow {
  readonly startJdeTt: number;
  readonly endJdeTt: number;
}

export interface ObservingWindows {
  readonly conditions: readonly AltitudeConditionState[];
  readonly events: readonly AltitudeEvent[];
  readonly windows: readonly ObservingWindow[];
}

export interface UpperTransit {
  readonly jdeTt: number;
  readonly target: PhysicalTarget;
  readonly sourceCode: number;
  readonly deltaTModel: Exclude<DeltaTModel, "default">;
}

export type Polar = "none" | "day" | "night";
export type PlanetTarget = Exclude<PhysicalTarget, "sun" | "moon">;

/** TT instants around the UT1 date's local solar transit; rise/set can lie outside that date. */
export interface SolarRiseSet {
  readonly target: "sun";
  readonly sourceCode: number;
  readonly deltaTModel: Exclude<DeltaTModel, "default">;
  readonly nutationModel: "iau1980";
  readonly polar: Polar;
  readonly riseJdeTt: number | null;
  readonly transitJdeTt: number;
  readonly setJdeTt: number | null;
  readonly h0Deg: number;
}

/** Representative TT instants in [0h,24h) UT1; a missing transit does not mean polar day or night. */
export interface LunarRiseSet {
  readonly target: "moon";
  readonly sourceCode: number;
  readonly deltaTModel: Exclude<DeltaTModel, "default">;
  readonly nutationModel: "iau1980";
  readonly polar: Polar;
  readonly riseJdeTt: number | null;
  readonly transitJdeTt: number | null;
  readonly setJdeTt: number | null;
  readonly refraction: Readonly<{ model: RefractionOptions["model"]; temperatureC: number; pressureHpa: number }>;
}

/** Representative TT instants in a UT1 day, using an airless topocentric centre altitude. */
export interface PlanetRiseSet {
  readonly target: PlanetTarget;
  readonly sourceCode: number;
  readonly deltaTModel: Exclude<DeltaTModel, "default">;
  readonly nutationModel: "iau1980";
  readonly polar: Polar;
  readonly riseJdeTt: number | null;
  readonly transitJdeTt: number | null;
  readonly setJdeTt: number | null;
  readonly h0Deg: number;
}

/** Results are frozen copies. Wrong argument types throw TypeError; invalid values
 * throw RangeError; computation/resource failures and inconsistent native results throw CelestialError. */
export const riseSet: Readonly<{
  /** Standard h0 is -50/60 deg; -6/-12/-18 give twilight. Takes h0Deg, not weather parameters.
   * Longitude ±180 can select transits a day apart. */
  solar(dateUt1: GregorianDate, location: GeoLocation & { elevationM?: never }, options?: { h0Deg?: number | undefined }): SolarRiseSet;
  /** Geocentric threshold uses midday parallax and horizon atmosphere (default Bennett).
   * Of two rises or sets, returns the later; of two transits, the earlier.
   * A rise or set exactly at 0h UT1 is returned for neither neighbouring day. */
  lunar(dateUt1: GregorianDate, location: GeoLocation & { elevationM?: never }, options?: { refraction?: RefractionOptions | undefined }): LunarRiseSet;
  /** Topocentric coordinates already include parallax; standard h0 is -34/60 deg.
   * Every provider sample must fit its TT domain, including estimates outside the day.
   * The daily-query guide describes provider limits; JavaScript has no capability-query API. */
  planet(target: PlanetTarget, dateUt1: GregorianDate, site: Observer, options?: { h0Deg?: number | undefined }): PlanetRiseSet;
}>;

export const observer: Readonly<{
  /** UTC from 1972, or explicit UT1. Provider/Delta T guards apply without a chart/rate window. */
  position(target: PhysicalTarget, civil: CivilDateTime, options: ObserverPositionOptions): TopocentricPosition;
  /**
   * Detected centre-altitude crossings in [startJdeTt,endJdeTt), with fixed ALGO5/IAU1980.
   * Start events are included and already reflected in initiallySatisfied; end events are excluded.
   * Sampling can miss events without an error; no tangent events are returned.
   * @throws {RangeError} For invalid inputs, including weather outside [-90,60] C or [300,1100] hPa.
   * @throws {CelestialError} For detected near contacts, failed refinement, exhausted work or malformed success.
   * No failure returns a partial result. The returned graph is frozen and owns its values.
   */
  altitudeEvents(condition: AltitudeCondition, startJdeTt: number, endJdeTt: number, site: Observer): AltitudeEvents;
  /** Detected upper meridian passages in [start,end) JDE(TT), with altitudeEvents' sampling limits.
   * At a pole use the supplied longitude's meridian. */
  upperTransits(target: PhysicalTarget, startJdeTt: number, endJdeTt: number, site: Observer): readonly UpperTransit[];
  /**
   * Intersect conditions and retain their states and detected crossings, in JDE(TT).
   * Windows are maximal positive-duration intervals, not strict point sets at isolated equalities.
   * Windows are reconstructed from detected crossings; altitudeEvents' sampling limits apply.
   * An empty conjunction returns the whole interval; failure in any condition fails the whole query.
   */
  observingWindows(conditions: readonly AltitudeCondition[], startJdeTt: number, endJdeTt: number, site: Observer): ObservingWindows;
}>;

/** An unavailable module, computation, resource or protocol failure; invalid native input throws RangeError.
 * recorded is true when native reported a recognized error kind, even with an empty message.
 * Caller-owned WASM output buffers are limited to 16 MiB by this binding.
 */
export class CelestialError extends Error {
  constructor(operation: string, message: string, recorded: boolean);
  operation: string;
  recorded: boolean;
}

/**
 * Load the package-owned WASM module, resolving to undefined. Concurrent and completed calls share one promise.
 * A failed load preserves its original rejection and can be retried.
 * Namespace methods throw CelestialError with their operation and recorded=false until initialization completes,
 * before argument validation, including zero-count calls.
 */
export function init(): Promise<void>;

export const time: Readonly<{
  /**
   * Convert a UT1 civil moment to JD (UT1).
   * At the end of year 32767 rounding can reach JD 13689325.5. The C++ jd_to_ut1()
   * inverse rejects that rounded value, so a civil roundtrip is not guaranteed.
   */
  ut1ToJd(ut1: CivilDateTime): number;
  /**
   * Convert UT1 to JDE(TT) using the fixed ΔT model Algo5.
   * Input years [1, 32767]; shifted TT must stay representable.
   */
  ut1ToJde(ut1: CivilDateTime): number;
  /**
   * Convert finite JDE(TT) in [1867522.5, 13689325.5) to UT1 using the fixed ΔT model Algo5.
   * The lower endpoint returns 400-12-31; time.ut1ToJde() may return a JDE outside this inverse's input window.
   */
  jdeToUt1(jde: number): CivilDateTimeResult;
  /**
   * Convert UTC civil fields to JDE(TT); before 1972 uses the UT1 substitute with the fixed ΔT model Algo5.
   * Input years are in [1, 32767], and the shifted TT instant must stay representable.
   * Uses the fixed leap-second table and retains its final offset after the last entry.
   * Leap seconds and the 1972 model seam are not generally invertible.
   */
  utcToJde(utc: CivilDateTime): number;
  /**
   * Convert finite JDE(TT) in [1867522.5, 13689325.5) to UTC civil fields; year 400 is possible.
   * Before 1972 uses the UT1 substitute with the fixed ΔT model Algo5; retains the final leap-table offset afterward.
   * Leap seconds, leap-step midnight round-off and the 1972 seam do not promise an exact inverse.
   */
  jdeToUtc(jde: number): CivilDateTimeResult;
  /**
   * Local apparent sidereal time in [0, 360) degrees, at a finite JD on UT1 in Gregorian years [401, 32766].
   * Geographic longitude is finite, east-positive, in [-180, 180] degrees.
   * @throws {RangeError} For non-finite numbers, invalid longitude or a JD outside the native domain.
   * @throws {CelestialError} If the calculation fails or native success is malformed.
   */
  localApparentSiderealTime(jdUt1: number, longitudeDeg: number): number;
  /**
   * Delta T (TT - UT1), in seconds, for a finite decimal Gregorian year.
   * Default/algo5 is the current project model: algo2 before 2005, an IERS Bulletin A fit
   * through about 2026.75, then anchored Morrison et al. long-term extrapolation.
   * Algo1 (Xu Jianwei 2008), algo2 (Espenak and Meeus 2006), algo3 (Espenak 2014), and
   * algo4 (IERS Bulletin A / USNO predictions) are frozen comparison models. Algo2 also
   * remains the live pre-2005 branch of algo3, algo4, and algo5.
   * Algo1 requires year >= -4000; algo3 year < 3000; algo4 year < 2035.
   * Algo2, default and algo5 accept any finite year; that input bound is not an accuracy guarantee.
   */
  deltaT(year: number, model?: DeltaTModel): number;
}>;

export const sun: Readonly<{
  /** Apparent geocentric ecliptic coordinates at a TT-based JDE. */
  apparentGeocentricCoordinate(jde: number): EclipticCoordinateAu;
  /**
   * TT-based JDEs when the Sun reaches a finite apparent geocentric longitude in [0, 360) degrees.
   * The Gregorian year is in [1, 32766]; returns [] when that year has no crossing.
   */
  longitudeCrossings(year: number, longitudeDeg: number): number[];
  /** Equation of time in degrees of hour angle; multiply by 240 for seconds. */
  equationOfTime(jde: number): number;
  /**
   * Convert civil UTC to local apparent solar time; geographic longitude is east-positive in [-180, 180] degrees.
   * Input years are [1, 32767]; before 1972 UTC fields use the UT1 substitute.
   * The returned clock differs from UT1-based apparent solar time by UTC minus UT1.
   * After the last leap-table step, UT1 minus UTC is 69.184 seconds minus Delta T;
   * its magnitude is no longer bounded by 0.9 seconds.
   */
  apparentSolarTime(utc: CivilDateTime, longitudeDeg: number): CivilDateTimeResult;
}>;

export const moon: Readonly<{
  /** Apparent geocentric ecliptic coordinates at a TT-based JDE. */
  apparentGeocentricCoordinate(jde: number): EclipticCoordinateKm;
  illumination(jde: number): MoonIllumination;
  /** Position angle of the bright limb, in degrees eastward from north. */
  brightLimbPositionAngle(jde: number): number;
  /** TT-based JDEs of the selected phase in a Gregorian year in [1, 32766]. */
  phaseMoments(year: number, phase: MoonPhase): number[];
  /** The next count New Moon JDEs; the binding caps synchronous work at 4096 results. */
  newMoonsAfter(jde: number, count: number): number[];
  /** New Moon JDEs in a Gregorian year in [1, 32766]. */
  newMoonsInYear(year: number): number[];
}>;

export const jieqi: Readonly<{
  /**
   * UT1 civil moment for a Gregorian year in [401, 32766].
   * Not an east-eight wall date or UTC: pass momentUt1 through time.ut1ToJde(), then time.jdeToUtc(),
   * before applying a display offset.
   * The returned UT1 year can differ from the requested year.
   * @throws {RangeError} For inputs outside the native domain.
   * @throws {CelestialError} If the calculation fails or native success is malformed.
   */
  moment(year: number, index: Jieqi): JieqiMoment;
  /** Return the Chinese name of a Jieqi. */
  name(index: Jieqi): string;
}>;

/**
 * Calendar-date labels, not instants. Algo1 preserves HKO labels (1901-2099); algo2 computes
 * from VSOP87D / truncated ELP2000-82B (410-2500); algo3 is a baked hybrid (1600-2199), using HKO
 * for 1901-2099 and algo2-generated dates elsewhere. Choose table compatibility or computation,
 * not an assumed accuracy ranking. Algo2 renders TT through the library's UTC model, then +8 h:
 * UT1 proxy before 1972, the leap-second table from 1972, and frozen Delta AT = 37 s after its last entry.
 * All methods throw CelestialError with recorded=false before init() completes, before argument validation.
 */
export const lunar: Readonly<{
  /**
   * Inclusive lunar-year bounds reported by the native algorithm, not Gregorian-year bounds.
   * @throws {TypeError} If algorithm is not a string.
   * @throws {RangeError} If algorithm is unknown.
   * @throws {CelestialError} If the native range query fails.
   */
  supportedYearRange(algorithm: LunarAlgorithm): LunarYearRange;
  /**
   * Metadata for a lunar year; firstDay uses the selected algorithm's Gregorian date basis.
   * @throws {TypeError} For a non-string algorithm or a non-integer year.
   * @throws {RangeError} For an unknown algorithm, non-finite/unsafe year, or year outside its native range.
   * @throws {CelestialError} If computation fails or native success is malformed.
   */
  yearInfo(algorithm: LunarAlgorithm, year: number): LunarYearInfo;
  /**
   * Convert Gregorian date fields on the selected algorithm's basis, not a civil moment.
   * @throws {TypeError} For wrong types, missing own fields, fraction/isLeap tags, or non-integer date fields.
   * @throws {RangeError} For an unknown algorithm, non-finite/unsafe fields, an invalid Gregorian date,
   * or a date outside native Gregorian coverage.
   * @throws {CelestialError} If computation fails or native success is malformed.
   */
  fromGregorian(algorithm: LunarAlgorithm, date: GregorianDate): LunarDate;
  /**
   * Convert a traditional lunar month/day, with an explicit leap flag, to a Gregorian date label.
   * @throws {TypeError} For wrong types, missing own fields, a fraction tag, or non-integer date fields.
   * @throws {RangeError} For an unknown algorithm, non-finite/unsafe fields, a year outside its native range,
   * month/day outside [1, 12]/[1, 30], or a nonexistent leap month/day.
   * @throws {CelestialError} If computation fails or native success is malformed.
   */
  toGregorian(algorithm: LunarAlgorithm, date: LunarDate): GregorianDate;
}>;

export const chart: Readonly<{
  /**
   * Fixed-instant geocentric chart on the true ecliptic and equinox of date: apparent body positions
   * and mean/true node longitudes. Civil years 1885-2099; pre-1972 input requires scale="ut1".
   * Core requires JDE(TT) in [2409543.875, 2488069.125); Algo4 also requires JDE < 2464328.5.
   * UTC-derived UT1 is modelled, not observed DUT1. Ascendant round-off singularities and
   * Placidus polar limits are rejected. No failure returns a partial snapshot.
   * @throws {TypeError} For wrong types, missing own fields, inherited model or unknown option keys.
   * @throws {RangeError} For invalid civil dates, fractions, locations, selections or native domain rejection.
   * @throws {CelestialError} Before init, on allocation/computation failure or malformed native success.
   */
  snapshot(civil: CivilDateTime, options: ChartSnapshotOptions): ChartSnapshot;
}>;
