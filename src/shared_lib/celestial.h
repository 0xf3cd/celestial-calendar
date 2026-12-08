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

#ifndef CELESTIAL_CALENDAR_H
#define CELESTIAL_CALENDAR_H

/*
 * The published C-ABI of `libcelestial_calendar` (#67). Pure C — consumable from C,
 * ctypes, and any FFI. The `lib*.cpp` implementations include this header, so the
 * struct layouts below are the single source of truth; `c_header_check.c` pins the
 * offsets at compile time.
 *
 * The export set is exactly the entry points declared below: each one is marked
 * `CELESTIAL_API`, and consumers need no defines — the macro reads as dllimport
 * on Windows and default visibility elsewhere; only the library's own build defines
 * `CELESTIAL_BUILDING_DLL` (CMake injects it privately) to get dllexport.
 *
 * Public functions use the `celestial_` prefix, records `Celestial`, and codes `CELESTIAL_`.
 * ABI evolution policy (#129): within a major version, existing layouts and signatures
 * are frozen; `c_header_check.c` pins sizes and offsets at compile time. An incompatible
 * change needs a new major version or an explicitly named parallel function and record.
 * Initial declarations need no version suffix. Adding a struct or a function never breaks
 * the ABI; widening what an existing function accepts (as `algo` was widened to 3)
 * breaks neither the ABI nor the contract; narrowing it keeps the ABI but breaks
 * the contract, and needs a new major version just the same.
 *
 * Gregorian and civil output labels use astronomical years in [-32767, 32767], with
 * year 0 denoting 1 BCE.
 *
 * Error contract: no function throws across the boundary. Struct-returning functions
 * signal failure with `valid = false`; count and sized-text calls return `0` on failure.
 * Every recording call first clears the calling thread's error kind and message.
 * The two error readers preserve both values. Check the error kind to distinguish a
 * legal empty result from failure, even when allocating the error message failed.
 * Among calls with a total-count output parameter, only celestial_longitude_events,
 * celestial_longitude_stations, celestial_longitude_difference_events and celestial_upper_transits
 * permit a successful zero total. Other such calls have a positive total on success.
 * celestial_solar_lon_roots may return zero roots, and celestial_new_moons_after_jde
 * permits a zero request; check the error kind after these calls too.
 *
 * Thread-safety contract: every entry point may be called concurrently from any
 * number of threads, with no host-side synchronization. Errors are per-thread:
 * no thread observes another thread's kind or message. The library does not print errors.
 * Two computations memoize per argument — the jieqi moments and the algo-2 lunar year
 * info. Both caches are shared process-wide and never erased: the first call with a given
 * argument pays for it, later calls from any thread reuse the result, and memory grows
 * monotonically with the number of distinct arguments ever queried. Two threads that
 * miss on the same argument at once both compute it, and one of the results is discarded.
 * Separately, the first `celestial_gregorian_to_lunar` or `celestial_lunar_to_gregorian`
 * with `algo = 2` runs the astronomical pipeline once to establish its supported range;
 * unlike the caches above, that one blocks every thread that arrives while it is in
 * flight, and costs nothing afterwards. Everything else recomputes on each call, apart
 * from lookups of values already fixed before `main` — the supported ranges reported by
 * `celestial_get_supported_lunar_year_range`, which are settled at load time at the latest.
 *
 * Export protocol/ownership metadata is maintained in the ABI tooling alongside the
 * declaration parser. New declarations must have matching metadata and independent C11 pins.
 */

#include <stdbool.h>
#include <stdint.h>

/* #91: export marker for the entry points below — contract in the header block above. */
#ifdef _WIN32
  #if defined(CELESTIAL_BUILDING_DLL)
    #define CELESTIAL_API __declspec(dllexport)
  #else
    #define CELESTIAL_API __declspec(dllimport)
  #endif
#elif defined(__GNUC__) || defined(__clang__)
  #define CELESTIAL_API __attribute__((visibility("default")))
#else
  #define CELESTIAL_API
#endif

/* NOLINTBEGIN(modernize-use-trailing-return-type, modernize-use-using):
 * this header must stay valid C — C has neither trailing return types nor `using`. */

#ifdef __cplusplus
extern "C" {
#endif


/* ---------- Errors ---------- */

#define CELESTIAL_ERROR_NONE          UINT32_C(0)
#define CELESTIAL_ERROR_INVALID_INPUT UINT32_C(1)
#define CELESTIAL_ERROR_COMPUTATION   UINT32_C(2)
#define CELESTIAL_ERROR_RESOURCE      UINT32_C(3)
#define CELESTIAL_ERROR_INTERNAL      UINT32_C(4)

/**
 * @brief Get the last-error message of the calling thread.
 * @returns A pointer to a thread-local C string, empty if there is no recorded error.
 *          The pointer remains valid until the next recording call on this thread.
 *          Neither error reader clears the kind or message.
 * @note A failure can have an empty message if message allocation failed; read the kind.
 */
CELESTIAL_API const char *celestial_last_error(void);

/** @brief Read the calling thread's CELESTIAL_ERROR_* code without clearing its error. */
CELESTIAL_API uint32_t celestial_last_error_kind(void);


/* ---------- Julian Days ---------- */

typedef struct CelestialJulianDay {
  bool   valid; /* Indicates if the result is valid. */
  double value; /* The value. Either JD or JDE. */
} CelestialJulianDay;

/**
 * @brief Convert UT1 datetime to Julian Day Number (JD).
 * @param y The year, in [1, 32767].
 * @param m The month.
 * @param d The day.
 * @param fraction The fraction of the day. Must be in the range [0.0, 1.0).
 * @returns A `CelestialJulianDay` struct. JD is based on UT1.
 * @note At the end of year 32767, rounding can produce JD 13689325.5. The C++
 *       `jd_to_ut1()` inverse rejects that rounded value, so a civil roundtrip is not guaranteed.
 */
CELESTIAL_API CelestialJulianDay celestial_ut1_to_jd(int32_t y, uint32_t m, uint32_t d, double fraction);

/**
 * @brief Convert UT1 datetime to Julian Ephemeris Day Number (JDE).
 * @param y The year, in [1, 32767]; the ΔT-shifted TT instant must also stay representable.
 * @param m The month.
 * @param d The day.
 * @param fraction The fraction of the day. Must be in the range [0.0, 1.0).
 * @returns A `CelestialJulianDay` struct. JDE is based on TT.
 */
CELESTIAL_API CelestialJulianDay celestial_ut1_to_jde(int32_t y, uint32_t m, uint32_t d, double fraction);

typedef struct CelestialUT1Time {
  bool     valid;    /* Indicates if the result is valid. */
  int32_t  year;     /* The year; the inverse conversion can return year 400. */
  uint32_t month;    /* The month. */
  uint32_t day;      /* The day. */
  double   fraction; /* The fraction of the day, in the range [0.0, 1.0). */
} CelestialUT1Time;

/**
 * @brief Convert Julian Ephemeris Day Number (JDE) to UT1 datetime.
 * @param jde Finite JDE(TT) in [1867522.5, 13689325.5).
 * @returns A `CelestialUT1Time` struct.
 * @note Uses the fixed ΔT model Algo5 for TT minus UT1. The lower endpoint returns 400-12-31;
 *       `celestial_ut1_to_jde()` may return a JDE outside this inverse's input window.
 */
CELESTIAL_API CelestialUT1Time celestial_jde_to_ut1(double jde);

/** @brief A UTC civil result; before 1972-01-01 its fields use the UT1 substitute. */
typedef struct CelestialUTCTime {
  bool     valid;    /* Indicates if the result is valid. */
  int32_t  year;     /* The year; inverse conversion can return year 400. */
  uint32_t month;    /* The month. */
  uint32_t day;      /* The day. */
  double   fraction; /* The fraction of the day, in the range [0.0, 1.0). */
} CelestialUTCTime;

/**
 * @brief Convert UTC civil fields to TT-based Julian Ephemeris Day (JDE).
 * @param y The year, in [1, 32767]; the shifted TT instant must also stay representable.
 * @param m The month.
 * @param d The day.
 * @param fraction The fraction of the UTC day, in [0.0, 1.0); 23:59:60 is not representable.
 * @returns A `CelestialJulianDay` struct containing JDE(TT).
 * @note Before 1972-01-01 the input is treated as UT1 using the fixed ΔT model Algo5. Modern dates use the
 *       fixed leap-second table, retaining its final offset after the last entry.
 * @note The 1972 model seam and leap-second boundaries are not generally invertible.
 * @see celestial_jde_to_utc
 */
CELESTIAL_API CelestialJulianDay celestial_utc_to_jde(int32_t y, uint32_t m, uint32_t d, double fraction);

/**
 * @brief Convert TT-based Julian Ephemeris Day (JDE) to UTC civil fields.
 * @param jde_tt Finite JDE(TT) in [1867522.5, 13689325.5).
 * @returns A `CelestialUTCTime` struct; the lower endpoint can return a date in year 400.
 * @note Before 1972-01-01 the result uses the UT1 substitute with the fixed ΔT model Algo5. The final
 *       leap-second offset is retained beyond the table; leap seconds and the 1972 seam
 *       do not promise an exact inverse, including round-off at leap-step midnights.
 * @see celestial_utc_to_jde
 */
CELESTIAL_API CelestialUTCTime celestial_jde_to_utc(double jde_tt);


/* ---------- Sun and Moon Apparent Geocentric Position ---------- */

typedef struct CelestialSunCoordinate {
  bool   valid; /* Indicates if the result is valid. */
  double lon;   /* The longitude. In degrees. */
  double lat;   /* The latitude. In degrees. */
  double r;     /* The radius. In AU. */
} CelestialSunCoordinate;

/**
 * @brief Calculate the apparent geocentric position of the Sun.
 * @param jde The julian ephemeris day number, which is based on TT.
 * @returns A `CelestialSunCoordinate` struct.
 */
CELESTIAL_API CelestialSunCoordinate celestial_sun_apparent_geocentric_coord(double jde);

typedef struct CelestialMoonCoordinate {
  bool   valid; /* Indicates if the result is valid. */
  double lon;   /* The longitude. In degrees. */
  double lat;   /* The latitude. In degrees. */
  double r;     /* The radius. In KM. */
} CelestialMoonCoordinate;

/**
 * @brief Calculate the apparent geocentric position of the Moon.
 * @param jde The julian ephemeris day number, which is based on TT.
 * @returns A `CelestialMoonCoordinate` struct.
 */
CELESTIAL_API CelestialMoonCoordinate celestial_moon_apparent_geocentric_coord(double jde);

typedef struct CelestialMoonIllumination {
  bool   valid;          /* Indicates if the result is valid. */
  double illumination;   /* The illuminated fraction of the Moon's disk, in [0, 1]. */
  double elongation_deg; /* The apparent longitude difference Moon − Sun, in degrees, in [0, 360). */
} CelestialMoonIllumination;

/**
 * @brief Compute the Moon's illuminated fraction k and elongation at a JDE
 *        (Meeus ch. 48: k from (48.2)+(48.3)+(48.1)).
 * @param jde The julian ephemeris day number, which is based on TT.
 * @returns A `CelestialMoonIllumination` struct. `elongation_deg` is the apparent ecliptic longitude
 *          difference that defines the phases: 0° new, 90° first quarter, 180° full,
 *          270° last quarter.
 */
CELESTIAL_API CelestialMoonIllumination celestial_moon_illumination(double jde);

typedef struct CelestialMoonPositionAngle {
  bool   valid;     /* Indicates if the result is valid. */
  double angle_deg; /* Position angle of the Moon's bright limb, in [0, 360). */
} CelestialMoonPositionAngle;

/**
 * @brief Compute the position angle of the Moon's bright limb at a JDE (Meeus ch. 48, (48.5)).
 * @param jde The julian ephemeris day number, which is based on TT.
 * @returns A `CelestialMoonPositionAngle` struct; `angle_deg` is measured eastward from the north
 *          point of the disk, in [0, 360).
 */
CELESTIAL_API CelestialMoonPositionAngle celestial_moon_position_angle(double jde);


/* ---------- Moon Phase Moments ---------- */

/**
 * @brief Find the moments of a given Moon phase in `year`; the total count goes to `root_count`,
 *        up to `slot_count` of them are written to `slots`.
 * @param year The Gregorian year, in [1, 32766].
 * @param phase_kind The phase kind: 0 = New Moon, 1 = First Quarter, 2 = Full Moon, 3 = Last Quarter.
 * @param root_count Where the total count of the roots is written. Must not be null.
 *                   On every failure `*root_count` is set to 0.
 * @param slots The output slots, allocated and freed by the caller; may be null only when
 *              `slot_count` is 0.
 * @param slot_count The count of slots.
 * @returns How many slots are written.
 */
CELESTIAL_API uint32_t celestial_moon_phase_moments(int32_t year, uint8_t phase_kind, uint32_t *root_count, double *slots, uint32_t slot_count);


/* ---------- Solar Longitude Roots ---------- */

typedef struct CelestialDiscriminant {
  bool     valid; /* Indicates if the result is valid. */
  uint32_t count; /* The count of the roots, which is 0, 1, or 2. */
} CelestialDiscriminant;

/**
 * @brief Calculate the JDE discriminant — count how many times the Sun reaches the given
 *        geocentric `longitude` in the given `year`.
 * @param year The Gregorian year, in [1, 32766].
 * @param longitude The geocentric longitude in degrees, in [0, 360).
 * @returns A `CelestialDiscriminant` struct; `count` is 0, 1, or 2: the Sun won't reach the longitude
 *          in the year, reaches it once, or reaches it twice.
 */
CELESTIAL_API CelestialDiscriminant celestial_solar_lon_root_discriminant(int32_t year, double longitude);

/**
 * @brief Find the JDE(s) at which the Sun reaches `longitude` in `year`, written to `slots`.
 * @param year The Gregorian year, in [1, 32766].
 * @param longitude The geocentric longitude in degrees, in [0, 360).
 * @param slots The output slots, allocated and freed by the caller; may be null only when
 *              `slot_count` is 0.
 * @param slot_count The count of slots.
 * @returns How many slots are written.
 */
CELESTIAL_API uint32_t celestial_solar_lon_roots(int32_t year, double longitude, double *slots, uint32_t slot_count);


/* ---------- Sun Moon Conjunction ---------- */

/**
 * @brief Find the next `slot_count` new-moon JDE(s) after `jde`, written to `slots`.
 * @param jde The julian ephemeris day number, which is based on TT.
 * @param slots The output slots, allocated and freed by the caller; may be null only when
 *              `slot_count` is 0.
 * @param slot_count The count of slots.
 * @returns How many slots are written.
 */
CELESTIAL_API uint32_t celestial_new_moons_after_jde(double jde, double *slots, uint32_t slot_count);

/**
 * @brief Find the new-moon JDE(s) in `year`; the total count goes to `root_count`,
 *        up to `slot_count` of them are written to `slots`.
 * @param year The Gregorian year, in [1, 32766].
 * @param root_count Where the total count of the roots is written. Must not be null.
 *                   On every failure `*root_count` is set to 0.
 * @param slots The output slots, allocated and freed by the caller; may be null only when
 *              `slot_count` is 0.
 * @param slot_count The count of slots.
 * @returns How many slots are written.
 */
CELESTIAL_API uint32_t celestial_new_moons_in_year(int32_t year, uint32_t *root_count, double *slots, uint32_t slot_count);


/* ---------- Solar Time ---------- */

typedef struct CelestialEquationOfTime {
  bool   valid; /* Indicates if the result is valid. */
  double value; /* E in degrees of hour angle; x240 for seconds of time. */
} CelestialEquationOfTime;

/**
 * @brief Compute the equation of time E = apparent solar time - mean solar time
 *        (Meeus ch. 28).
 * @param jde The julian ephemeris day number, which is based on TT.
 * @returns A `CelestialEquationOfTime` struct; `value` is E in degrees of hour angle
 *          (x240 = seconds of time).
 */
CELESTIAL_API CelestialEquationOfTime celestial_equation_of_time(double jde);

typedef struct CelestialApparentSolarTime {
  bool     valid;    /* Indicates if the result is valid. */
  int32_t  year;     /* The year of the local apparent solar date. */
  uint32_t month;    /* The month of the local apparent solar date. */
  uint32_t day;      /* The day of the local apparent solar date. */
  double   fraction; /* The fraction of the local apparent solar day, in the range [0.0, 1.0). */
} CelestialApparentSolarTime;

/**
 * @brief Convert a civil UTC moment to local apparent (true) solar time.
 * @param y The year (UTC), in [1, 32767]; the shifted TT instant must also stay representable.
 * @param m The month (UTC).
 * @param d The day (UTC).
 * @param fraction The fraction of the day (UTC). Must be in the range [0.0, 1.0).
 * @param longitude The observer's geographic longitude in degrees, positive east, in [-180, 180].
 * @returns A `CelestialApparentSolarTime` struct; the local apparent solar date may differ from the
 *          input UTC date — a large enough longitude shifts the moment across midnight.
 * @note Before 1972-01-01, UTC fields use the UT1 substitute. The returned clock differs from
 *       UT1-based apparent solar time by UTC minus UT1. After the last leap-table step,
 *       UT1 minus UTC is 69.184 s minus Delta T; its magnitude is no longer bounded by 0.9 s.
 *       See `docs/DESIGN.md#time-scales`.
 */
CELESTIAL_API CelestialApparentSolarTime celestial_apparent_solar_time(int32_t y, uint32_t m, uint32_t d, double fraction, double longitude);


/* ---------- Sidereal Time ---------- */

typedef struct CelestialSiderealTime {
  bool   valid; /* Indicates if the result is valid. */
  double value; /* The local apparent sidereal time, in degrees, in [0, 360). */
} CelestialSiderealTime;

/**
 * @brief Compute the Local Apparent Sidereal Time (LAST) for an observer.
 * @param jd_ut1 The julian day number, which is based on **UT1**. Declared domain:
 *        Gregorian years in [401, 32766].
 * @param longitude The observer's geographic longitude in degrees, positive east, in [-180, 180].
 * @returns A `CelestialSiderealTime` struct. The ΔT model is fixed Algo5 and the
 *          nutation model is fixed IAU 1980.
 */
CELESTIAL_API CelestialSiderealTime celestial_local_apparent_sidereal_time(double jd_ut1, double longitude);


/* ---------- Jieqi ---------- */

typedef struct CelestialJieqiMomentQuery {
  bool     valid;  /* Indicates if the result is valid. */
  uint8_t  jq_idx; /* The Jieqi index in [0, 24), in ecliptic order: 0 = 立春 (Lichun) … 23 = 大寒. */
  int32_t  y;      /* The year. */
  uint32_t m;      /* The month. */
  uint32_t d;      /* The day. */
  double   frac;   /* The fraction of the day, in the range [0.0, 1.0). */
} CelestialJieqiMomentQuery;

/**
 * @brief Query the accurate UT1 moment of the Jieqi in the given `year`.
 * @param year The Gregorian year, in [401, 32766].
 * @param jq_idx The Jieqi index in [0, 24), in ecliptic order: 0 = 立春 (Lichun) … 23 = 大寒.
 * @returns A `CelestialJieqiMomentQuery` struct.
 * @note The returned civil moment is UT1 (from TT through ΔT algo5), not UTC. While leap
 *       seconds are applied, |UT1 − UTC| < 0.9 s; past the last ΔAT table step the modelled
 *       UT1 − UTC is (ΔAT + 32.184 s) − ΔT, no longer bounded by 0.9 s (#115). The gap by
 *       era: `docs/DESIGN.md#time-scales`.
 * @note The returned date is not an east-eight wall date; rendering the same instant at a
 *       fixed UTC+8 offset can change its calendar date.
 *       Convert both instants to one time scale before comparing a Jieqi moment with a UTC cutoff.
 *       For UTC display, pass the returned UT1 fields through `celestial_ut1_to_jde()`, then
 *       `celestial_jde_to_utc()`, before applying a display offset.
 */
CELESTIAL_API CelestialJieqiMomentQuery celestial_query_jieqi_moment(int32_t year, uint8_t jq_idx);

/**
 * @brief Size or write the UTF-8 Chinese name of the Jieqi.
 * @param jq_idx The Jieqi index in [0, 24), in ecliptic order: 0 = 立春 (Lichun) … 23 = 大寒.
 * @param buf Caller-owned buffer; may be null only when buf_size is zero.
 * @param buf_size Available bytes, including the NUL terminator; zero queries the size.
 * @returns Required bytes including NUL, or zero on failure. Positive buf_size writes
 *          at most buf_size - 1 payload bytes and a terminating NUL, truncating if needed.
 * @note The current names need at most 7 bytes including NUL; bindings query the size dynamically.
 */
CELESTIAL_API uint32_t celestial_get_jieqi_name(uint8_t jq_idx, char *buf, uint32_t buf_size);


/* ---------- Lunar Calendar ---------- */

typedef struct CelestialSupportedLunarYearRange {
  bool    valid; /* Indicates if the result is valid. */
  int32_t start; /* The first supported lunar year. */
  int32_t end;   /* The last supported lunar year. */
} CelestialSupportedLunarYearRange;

/**
 * @brief Get the supported lunar year range of the algorithm.
 * @param algo The algorithm. Expected to be 1, 2, or 3.
 * @returns A `CelestialSupportedLunarYearRange` struct.
 * @details Algorithm profiles:
 *          - 1: preserves the published HKO calendar-date labels for 1901-2099;
 *          - 2: computation from VSOP87D/ELP2000-82B for 410-2500, with TT moments rendered
 *            through the library's UTC model and then a fixed east-eight offset; that model uses
 *            UT1 as a pre-1972 proxy, the ΔAT table from 1972 through its final announced step,
 *            and a frozen ΔAT of 37 s afterward;
 *          - 3: a baked table for 1600-2199, using algorithm 1 for 1901-2099 and algorithm 2
 *            for the other years.
 */
CELESTIAL_API CelestialSupportedLunarYearRange celestial_get_supported_lunar_year_range(uint8_t algo);

typedef struct CelestialLunarYearInfo {
  bool     valid;      /* Indicates if the result is valid. */
  int32_t  year;       /* Gregorian year of the first day of the lunar year. */
  uint8_t  month;      /* Gregorian month of the first day of the lunar year. */
  uint8_t  day;        /* Gregorian day of the first day of the lunar year. */
  uint8_t  leap_month; /* The leap month (1-12) in **traditional** numbering, or 0 if none. */
  uint16_t month_len;  /* Least 12/13 bits, one per month in calendar order (bit 0 = the first
                          month): 1 = 30-day month, 0 = 29-day month. A leap month occupies a
                          bit of its own, so with `leap_month = 2` the bits run 1, 2, leap 2,
                           3, … . `celestial_gregorian_to_lunar` and `celestial_lunar_to_gregorian`
                           use traditional numbering + `is_leap`, where that leap month is
                          `month = 2, is_leap = true`. */
} CelestialLunarYearInfo;

/**
 * @brief Get the lunar year information for the given year.
 * @param algo The algorithm profile described by `celestial_get_supported_lunar_year_range`.
 * @param year The lunar year. Outside the range `celestial_get_supported_lunar_year_range` reports for
 *             `algo`, the result is `valid = false`.
 * @returns A `CelestialLunarYearInfo` struct.
 */
CELESTIAL_API CelestialLunarYearInfo celestial_get_lunar_year_info(uint8_t algo, int32_t year);

typedef struct CelestialLunarDate {
  bool    valid;   /* Indicates if the result is valid. */
  int32_t year;    /* The lunar year. */
  uint8_t month;   /* The lunar month, in traditional numbering (1-12). */
  bool    is_leap; /* Whether the month is the leap month. */
  uint8_t day;     /* The day of the lunar month. */
} CelestialLunarDate;

typedef struct CelestialGregorianDate {
  bool    valid; /* Indicates if the result is valid. */
  int32_t year;  /* The year. */
  uint8_t month; /* The month. */
  uint8_t day;   /* The day. */
} CelestialGregorianDate;

/**
 * @brief Convert a Gregorian date to a lunar date.
 * @param algo The algorithm profile described by `celestial_get_supported_lunar_year_range`.
 * @param year The Gregorian year, in [-32767, 32767]; an unrepresentable integer is rejected,
 *             never narrowed to an aliased year.
 * @param month The Gregorian month.
 * @param day The Gregorian day of the month.
 * @returns A `CelestialLunarDate` struct; `valid = false` when `algo` is unknown, the input is not a
 *          real Gregorian date, or it falls outside the Gregorian span the algorithm covers —
 *          that span runs from the first day of lunar year `start` to the last day of lunar
 *          year `end` (`start`/`end` as `celestial_get_supported_lunar_year_range` reports them), so it
 *          begins and ends mid-Gregorian-year at both ends.
 * @note The lunar month is in **traditional numbering** (1-12) plus the `is_leap` flag —
 *       a leap month carries its predecessor's number with `is_leap = true`: in lunar 2023
 *       (leap 2nd month), the leap 2nd month is `month = 2, is_leap = true`, and the
 *       traditional 3rd month is `month = 3, is_leap = false`. This is NOT the positional
 *       month index that `CelestialLunarYearInfo.month_len` is indexed by.
 * @note The Gregorian input is a calendar-date label on the selected algorithm's basis, not
 *       an instant.
 */
CELESTIAL_API CelestialLunarDate celestial_gregorian_to_lunar(uint8_t algo, int32_t year, uint8_t month, uint8_t day);

/**
 * @brief Convert a lunar date to a Gregorian date.
 * @param algo The algorithm profile described by `celestial_get_supported_lunar_year_range`.
 * @param year The lunar year.
 * @param month The lunar month, in traditional numbering (1-12) — see `celestial_gregorian_to_lunar`.
 * @param is_leap Whether the month is the leap month. `true` is accepted only on the year's
 *                actual leap month — `month = 2` in lunar 2023, and no month at all in a year
 *                that has none.
 * @param day The day of the lunar month.
 * @returns A `CelestialGregorianDate` struct; `valid = false` when the input does not name a real
 *          lunar date (bad `algo`, year out of range, no such leap month, day out of range).
 * @note The returned Gregorian value is a calendar-date label on the selected algorithm's
 *       basis, not an instant; see `celestial_gregorian_to_lunar`.
 */
CELESTIAL_API CelestialGregorianDate celestial_lunar_to_gregorian(uint8_t algo, int32_t year, uint8_t month, bool is_leap, uint8_t day);


/* ---------- Shared Target, Model and Geometry Codes ---------- */

#define CELESTIAL_CIVIL_SCALE_UTC UINT32_C(0)
#define CELESTIAL_CIVIL_SCALE_UT1 UINT32_C(1)

#define CELESTIAL_HOUSE_SYSTEM_EQUAL      UINT32_C(0)
#define CELESTIAL_HOUSE_SYSTEM_WHOLE_SIGN UINT32_C(1)
#define CELESTIAL_HOUSE_SYSTEM_PLACIDUS   UINT32_C(2)

#define CELESTIAL_DELTA_T_MODEL_DEFAULT UINT32_C(0)
#define CELESTIAL_DELTA_T_MODEL_ALGO1   UINT32_C(1)
#define CELESTIAL_DELTA_T_MODEL_ALGO2   UINT32_C(2)
#define CELESTIAL_DELTA_T_MODEL_ALGO3   UINT32_C(3)
#define CELESTIAL_DELTA_T_MODEL_ALGO4   UINT32_C(4)
#define CELESTIAL_DELTA_T_MODEL_ALGO5   UINT32_C(5)

#define CELESTIAL_TARGET_SUN             UINT32_C(0)
#define CELESTIAL_TARGET_MOON            UINT32_C(1)
#define CELESTIAL_TARGET_MERCURY         UINT32_C(2)
#define CELESTIAL_TARGET_VENUS           UINT32_C(3)
#define CELESTIAL_TARGET_MARS            UINT32_C(4)
#define CELESTIAL_TARGET_JUPITER         UINT32_C(5)
#define CELESTIAL_TARGET_SATURN          UINT32_C(6)
#define CELESTIAL_TARGET_URANUS          UINT32_C(7)
#define CELESTIAL_TARGET_NEPTUNE         UINT32_C(8)
#define CELESTIAL_TARGET_PLUTO           UINT32_C(9)
#define CELESTIAL_TARGET_MEAN_ASCENDING  UINT32_C(10)
#define CELESTIAL_TARGET_MEAN_DESCENDING UINT32_C(11)
#define CELESTIAL_TARGET_TRUE_ASCENDING  UINT32_C(12)
#define CELESTIAL_TARGET_TRUE_DESCENDING UINT32_C(13)
#define CELESTIAL_TARGET_ALL             UINT32_C(0xFFFFFFFF)

#define CELESTIAL_POSITION_SOURCE_SUN_VSOP87D               UINT32_C(1)
#define CELESTIAL_POSITION_SOURCE_MOON_ELP2000_82B_TRUNC    UINT32_C(2)
#define CELESTIAL_POSITION_SOURCE_PLANET_VSOP87D            UINT32_C(3)
#define CELESTIAL_POSITION_SOURCE_PLUTO_PLUTO95_APPARENT    UINT32_C(4)
#define CELESTIAL_POSITION_SOURCE_NODE_MEAN                 UINT32_C(5)
#define CELESTIAL_POSITION_SOURCE_NODE_TRUE_MEEUS_FIVE_TERM UINT32_C(6)

#define CELESTIAL_NUTATION_MODEL_DEFAULT  UINT32_C(0)
#define CELESTIAL_NUTATION_MODEL_MEEUS    UINT32_C(1)
#define CELESTIAL_NUTATION_MODEL_IAU_1980 UINT32_C(2)

/* Latitude (or equatorial declination) is present in every chart/position record.
 * Distance is present only for physical targets; absent storage has no value semantics. */
#define CELESTIAL_PRESENT_LATITUDE UINT32_C(1)
#define CELESTIAL_PRESENT_DISTANCE UINT32_C(2)


/* ---------- Delta T ---------- */

typedef struct CelestialDeltaT {
  bool valid;                   /* Indicates if the result is valid. */
  uint32_t model_identity_code; /* Resolved CELESTIAL_DELTA_T_MODEL_* value, never DEFAULT. */
  double value;                 /* TT - UT1, in seconds. */
} CelestialDeltaT;

/**
 * @brief Compute TT - UT1 in seconds using the selected Delta T model.
 * @param year A finite decimal Gregorian year at which the model is evaluated.
 * @param model_code A CELESTIAL_DELTA_T_MODEL_* selector; DEFAULT resolves to the core default.
 * @returns The value and resolved model identity; valid is false on failure.
 * @note Algo1 requires year >= -4000, Algo3 year < 3000, and Algo4 year < 2035.
 *       These are evaluation-instant guards, not a universal bound on a converted TT value.
 */
CELESTIAL_API CelestialDeltaT celestial_delta_t(double year, uint32_t model_code);


/* ---------- Chart Snapshot ---------- */

/** @brief One geocentric target in the true ecliptic and equinox of date. */
typedef struct CelestialChartBody {
  uint32_t target_code;                 /* A CELESTIAL_TARGET_* code; records follow code order 0-13. */
  uint32_t source_code;                 /* Resolved CELESTIAL_POSITION_SOURCE_* identity. */
  uint32_t present_fields;              /* CELESTIAL_PRESENT_* bits; absent fields are unused storage, not sentinels. */
  double longitude_deg;                 /* In [0, 360). */
  double latitude_deg;                  /* Present for every target, including the nodes' known zero latitude. */
  double distance_au;                   /* Present for Sun, Moon and planets; absent for nodes. */
  double longitude_rate_deg_per_tt_day; /* Published seven-point signed rate; negative means retrograde at this instant. */
} CelestialChartBody;

/** @brief Four axes and twelve cusps in degrees, each in [0, 360); cusps are houses 1-12. */
typedef struct CelestialChartHouses {
  double ascendant_deg;
  double midheaven_deg;
  double descendant_deg;
  double imum_coeli_deg;
  double cusps_deg[12];
} CelestialChartHouses;

/** @brief A complete independent value; consume the payload only when valid is true. */
typedef struct CelestialChartSnapshot {
  bool valid;
  uint32_t delta_t_identity_code;  /* Resolved CELESTIAL_DELTA_T_MODEL_* value, never DEFAULT. */
  uint32_t nutation_identity_code; /* Resolved CELESTIAL_NUTATION_MODEL_* value for houses, never DEFAULT. */
  double jd_ut1;
  double jde_tt;
  CelestialChartBody bodies[14];
  CelestialChartHouses houses;
} CelestialChartSnapshot;

/**
 * @brief Calculate a complete chart at an explicitly scaled civil instant.
 * @param year Gregorian civil year in [1885, 2100).
 * @param month Gregorian month in [1, 12].
 * @param day A valid day of the Gregorian month.
 * @param fraction Finite fraction of the civil day in [0, 1); inserted leap seconds are outside the input.
 * @param civil_scale_code CELESTIAL_CIVIL_SCALE_UTC (from 1972-01-01) or CELESTIAL_CIVIL_SCALE_UT1.
 * @param latitude_deg North-positive latitude in (-90, 90).
 * @param longitude_deg East-positive longitude in [-180, 180].
 * @param house_system_code A CELESTIAL_HOUSE_SYSTEM_* code; Placidus rejects polar geometry.
 *                          All systems reject an Ascendant direction unresolved at round-off.
 * @param delta_t_model_code A CELESTIAL_DELTA_T_MODEL_* selector; DEFAULT resolves to the core default.
 * @returns A CelestialChartSnapshot by value. On failure valid is false; read
 *          celestial_last_error_kind and celestial_last_error for the cause. Invalid payload
 *          and padding bytes have no contract. There is no partial result.
 * @note JDE(TT) must be in [2409543.875, 2488069.125); Algo4 additionally requires JDE(TT) < 2464328.5.
 *       UT1 derived from UTC is modelled through the selected Delta T, not observed DUT1.
 *       Location affects houses only; timezone conversion is the caller's responsibility.
 *       Houses use the house operation's default nutation; bodies use fixed IAU 1980.
 */
CELESTIAL_API CelestialChartSnapshot celestial_chart_snapshot(int32_t year, uint32_t month, uint32_t day, double fraction, uint32_t civil_scale_code, double latitude_deg, double longitude_deg, uint32_t house_system_code, uint32_t delta_t_model_code);


/* ---------- Ephemeris Events ---------- */

/*
 * #303: interval longitude events over the same fourteen targets as the chart,
 * in CELESTIAL_TARGET_* order. Times are JDE(TT) and rates are degrees per TT day,
 * mirroring docs/EPHEMERIS_EVENTS.md. Angles carry no
 * names or interpretations — the API never speaks aspects or orbs.
 *
 * Buffer protocol: one call reports the total through `event_count` and writes up to
 * `slot_count` records into caller-owned `slots` (NULL only when `slot_count` is 0).
 * The return value is how many records were written; when the total exceeds the
 * capacity the fill is truncated and `event_count` still reports the full total, so the
 * overflow is observable, never silent. Records are in strict chronological order.
 * A zero total is a legal outcome; every failure also leaves `*event_count` at 0, and
 * is told apart from an empty success by `celestial_last_error_kind`.
 */

#define CELESTIAL_EVENT_DIRECTION_INCREASING UINT32_C(0)
#define CELESTIAL_EVENT_DIRECTION_DECREASING UINT32_C(1)
#define CELESTIAL_EVENT_DIRECTION_TANGENT    UINT32_C(2)

#define CELESTIAL_EVENT_MOTION_DIRECT     UINT32_C(0)
#define CELESTIAL_EVENT_MOTION_RETROGRADE UINT32_C(1)

/** @brief One longitude crossing or exact numerical contact at the supplied level. */
typedef struct CelestialLongitudeEventRecord {
  double   jde_tt;                        /* JDE(TT) of the event, on the reported 2^-30-day lattice. */
  double   longitude_deg;                 /* Apparent geocentric longitude at the event, in degrees; not
                                             normalized — values on either side of a branch cut stay raw. */
  double   longitude_rate_deg_per_tt_day; /* The seven-point ephemeris::longitude_rate at the event. */
  uint32_t direction_code;                /* A CELESTIAL_EVENT_DIRECTION_* code. */
} CelestialLongitudeEventRecord;

/** @brief One stationary instant of the seven-point ephemeris::longitude_rate. */
typedef struct CelestialStationEventRecord {
  double   jde_tt;                        /* JDE(TT) of the stationary instant. */
  double   longitude_deg;                 /* Apparent geocentric longitude at the event, in degrees; not
                                             normalized — values on either side of a branch cut stay raw. */
  double   longitude_rate_deg_per_tt_day; /* The published rate at the event; need not be bitwise zero. */
  uint32_t motion_before_code;            /* A CELESTIAL_EVENT_MOTION_* code: certified motion before the instant. */
  uint32_t motion_after_code;             /* A CELESTIAL_EVENT_MOTION_* code: certified motion after the instant. */
} CelestialStationEventRecord;

/** @brief One event of the directed, canonical longitude difference first minus second. */
typedef struct CelestialLongitudeDifferenceEventRecord {
  double   jde_tt;                              /* JDE(TT) of the event. */
  double   longitude_a_deg;                     /* First target's longitude at the event, in degrees; not normalized. */
  double   longitude_b_deg;                     /* Second target's longitude at the event, in degrees; not normalized. */
  double   longitude_rate_a_deg_per_tt_day;     /* First target's published rate at the event. */
  double   longitude_rate_b_deg_per_tt_day;     /* Second target's published rate at the event. */
  double   signed_difference_deg;               /* Canonical (first - second) difference, in (-180, 180]. */
  uint32_t direction_code;                      /* A CELESTIAL_EVENT_DIRECTION_* code. */
} CelestialLongitudeDifferenceEventRecord;

/**
 * @brief Find the JDE(TT)s where `target`'s apparent geocentric longitude reaches
 *        `target_longitude_deg` in the half-open interval [start, end), written to `slots`.
 * @param target_code A CELESTIAL_TARGET_* code.
 * @param target_longitude_deg A finite angle in degrees; whole-turn shifts denote the same level.
 * @param start_jde_tt Inclusive start, finite, within the target's longitude-rate domain.
 * @param end_jde_tt Exclusive end; the nonempty span must not exceed 3660 TT days.
 * @param event_count Where the total count of events is written. Must not be null.
 *                    On every failure `*event_count` is set to 0; a zero total is also
 *                    the legal no-event outcome, disambiguated by `celestial_last_error_kind`.
 * @param slots The output slots, allocated and freed by the caller; may be null only when
 *              `slot_count` is 0.
 * @param slot_count The count of slots.
 * @returns How many slots are written, in chronological order, at most min(total, slot_count).
 * @note Longitudes are apparent, geocentric and tropical; node longitudes follow
 *       lunar_node::position. Exact numerical contacts are reported for a target equal
 *       to the query-independent stationary output, never within an angular window.
 *       Numerical ambiguity or work-limit exhaustion fails the whole query — no partial
 *       list is ever returned. See docs/EPHEMERIS_EVENTS.md for domains and the
 *       conditional floating-point contract.
 */
CELESTIAL_API uint32_t celestial_longitude_events(uint32_t target_code, double target_longitude_deg, double start_jde_tt, double end_jde_tt, uint32_t *event_count, CelestialLongitudeEventRecord *slots, uint32_t slot_count);

/**
 * @brief Find longitude stations (zeros of `target`'s seven-point ephemeris::longitude_rate)
 *        in the half-open interval [start, end), written to `slots`.
 * @param target_code A CELESTIAL_TARGET_* code.
 * @param start_jde_tt Inclusive start, finite, within the target's longitude-rate domain.
 * @param end_jde_tt Exclusive end; the nonempty span must not exceed 3660 TT days.
 * @param event_count Where the total count of events is written. Must not be null.
 *                    On every failure `*event_count` is set to 0.
 * @param slots The output slots, allocated and freed by the caller; may be null only when
 *              `slot_count` is 0.
 * @param slot_count The count of slots.
 * @returns How many slots are written, in chronological order, at most min(total, slot_count).
 * @note Targets whose certified rate bounds exclude a station return a legal empty list.
 *       The motion codes describe the certified sign on each side; the reported rate
 *       need not be bitwise zero. The floating-point premises are the same as for
 *       `celestial_longitude_events`.
 */
CELESTIAL_API uint32_t celestial_longitude_stations(uint32_t target_code, double start_jde_tt, double end_jde_tt, uint32_t *event_count, CelestialStationEventRecord *slots, uint32_t slot_count);

/**
 * @brief Find the JDE(TT)s where the directed difference (first - second) of the two
 *        targets' apparent geocentric longitudes reaches `target_difference_deg` in the
 *        half-open interval [start, end), written to `slots`.
 * @param first_target_code A CELESTIAL_TARGET_* code.
 * @param second_target_code A CELESTIAL_TARGET_* code, distinct from the first.
 * @param target_difference_deg A finite signed angle in degrees, canonicalized to (-180, 180].
 * @param start_jde_tt Inclusive start, finite, within the intersection of the two targets'
 *                     longitude-rate domains.
 * @param end_jde_tt Exclusive end; the nonempty span must not exceed 3660 TT days.
 * @param event_count Where the total count of events is written. Must not be null.
 *                    On every failure `*event_count` is set to 0.
 * @param slots The output slots, allocated and freed by the caller; may be null only when
 *              `slot_count` is 0.
 * @param slot_count The count of slots.
 * @returns How many slots are written, in chronological order, at most min(total, slot_count).
 * @note A constant mismatch (antipodal node pairs whose opposition angle is not the
 *       target) is a legal empty list; a continuously satisfied relation fails.
 * @note Reversing the two targets reverses the requested angle and crossing direction.
 *       Self-pairs and continuously satisfied relations are invalid; numerical ambiguity
 *       or work-limit exhaustion fails the whole query. The floating-point premises are
 *       the same as for `celestial_longitude_events`.
 */
CELESTIAL_API uint32_t celestial_longitude_difference_events(uint32_t first_target_code, uint32_t second_target_code, double target_difference_deg, double start_jde_tt, double end_jde_tt, uint32_t *event_count, CelestialLongitudeDifferenceEventRecord *slots, uint32_t slot_count);


/* ---------- Capabilities and Model Identities ---------- */

#define CELESTIAL_OPERATION_POSITION       UINT32_C(0)
#define CELESTIAL_OPERATION_LONGITUDE_RATE UINT32_C(1)
#define CELESTIAL_OPERATION_EVENTS         UINT32_C(2)
#define CELESTIAL_OPERATION_HOUSES         UINT32_C(3)
#define CELESTIAL_OPERATION_EQUATORIAL     UINT32_C(4)
#define CELESTIAL_OPERATION_CHART          UINT32_C(5)
#define CELESTIAL_OPERATION_DELTA_T        UINT32_C(6)
#define CELESTIAL_OPERATION_TOPOCENTRIC    UINT32_C(7)
#define CELESTIAL_OPERATION_APPARENT_DIAMETER UINT32_C(8)
#define CELESTIAL_OPERATION_RISE_SET         UINT32_C(9)

#define CELESTIAL_STATUS_SOURCE_WINDOW           UINT32_C(0)
#define CELESTIAL_STATUS_IMPLEMENTATION_WINDOW   UINT32_C(1)
#define CELESTIAL_STATUS_FINITE_INPUT_EVALUATION UINT32_C(2)

#define CELESTIAL_MODEL_KIND_DELTA_T         UINT32_C(0)
#define CELESTIAL_MODEL_KIND_NUTATION        UINT32_C(1)
#define CELESTIAL_MODEL_KIND_POSITION_SOURCE UINT32_C(2)
#define CELESTIAL_MODEL_KIND_ALL             UINT32_C(0xFFFFFFFF)

#define CELESTIAL_MODEL_STATUS_CURRENT UINT32_C(0)
#define CELESTIAL_MODEL_STATUS_FROZEN  UINT32_C(1)

/* Explicit identities are 1-based within each CELESTIAL_MODEL_KIND_* kind; a model key
 * is the kind/identity pair. Selectable models use these same values as selectors.
 * DEFAULT (0) is input-only where an operation supports it; position sources have no DEFAULT.
 * Each operation describes its own model use and DEFAULT resolution. */
/**
 * @brief One TT operation's input bounds for one target.
 * @note Domain ends are NaN where no explicit JDE(TT) bound exists. With
 *       CELESTIAL_STATUS_FINITE_INPUT_EVALUATION, finite input is admitted to evaluation,
 *       but coordinate checks or computation can still fail. These bounds promise neither
 *       accuracy nor physical plausibility; validation coverage is described separately
 *       by celestial_capability_text. Civil houses use celestial_house_capability instead.
 */
typedef struct CelestialCapabilityRecord {
  uint32_t operation_code;        /* CELESTIAL_OPERATION_POSITION, LONGITUDE_RATE, EVENTS or EQUATORIAL. */
  uint32_t subject_code;          /* A CELESTIAL_TARGET_* code. */
  uint32_t status_code;           /* A CELESTIAL_STATUS_* code naming the kind of input bound. */
  uint32_t source_code;           /* A CELESTIAL_POSITION_SOURCE_* identity. */
  double domain_start_jde_tt;     /* Inclusive; NaN = no lower bound. */
  double domain_end_jde_tt;       /* Exclusive; NaN = no upper bound. */
  uint32_t maximum_span_tt_days;  /* EVENTS: 3660; 0 = no span limit. */
} CelestialCapabilityRecord;

/** @brief One registered model identity with its applicability.
 * @note Both domain ends are NaN where no explicit bound exists. Evaluation-instant guards
 *       do not imply a universal limit on converted TT output; see celestial_model_identity_text.
 */
typedef struct CelestialModelIdentityRecord {
  uint32_t kind_code;           /* A CELESTIAL_MODEL_KIND_* code, not ALL. */
  uint32_t identity_code;       /* Explicit model value within kind; never DEFAULT (0). */
  uint32_t status_code;         /* CELESTIAL_MODEL_STATUS_CURRENT or CELESTIAL_MODEL_STATUS_FROZEN. */
  double domain_start_jde_tt;   /* Inclusive evaluation-instant bound in JDE(TT); NaN = no explicit bound. */
  double domain_end_jde_tt;     /* Exclusive evaluation-instant bound; see the model text for decimal-year guards. */
} CelestialModelIdentityRecord;

/**
 * @brief List declared TT input bounds and sources for target operations.
 * @param operation_code CELESTIAL_OPERATION_POSITION, CELESTIAL_OPERATION_LONGITUDE_RATE,
 *                       CELESTIAL_OPERATION_EVENTS or CELESTIAL_OPERATION_EQUATORIAL.
 *                       Unknown codes and operations without TT target records fail.
 * @param subject_code A CELESTIAL_TARGET_* code, or CELESTIAL_TARGET_ALL for every target;
 *                     unknown target codes fail.
 * @param record_count Where the total count of records is written. Must not be null.
 *                     On every failure `*record_count` is set to 0.
 * @param slots The output slots, allocated and freed by the caller; may be null only when
 *              `slot_count` is 0.
 * @param slot_count The count of slots.
 * @returns How many slots are written, at most min(total, slot_count); records follow
 *          CELESTIAL_TARGET_* code order.
 * @note Bounds come from the operation's defining constants; passing them does not promise
 *       successful computation or accuracy. For HOUSES use celestial_house_capability;
 *       HOUSES, CHART and DELTA_T model use is described by celestial_capability_text.
 */
CELESTIAL_API uint32_t celestial_capabilities(uint32_t operation_code, uint32_t subject_code, uint32_t *record_count, CelestialCapabilityRecord *slots, uint32_t slot_count);

/**
 * @brief Enumerate the registered model identities (Delta T, nutation, position sources).
 * @param kind_code A CELESTIAL_MODEL_KIND_* code, or CELESTIAL_MODEL_KIND_ALL for every kind.
 *                  Unknown kinds fail.
 * @param record_count Where the total count of records is written. Must not be null.
 *                     On every failure `*record_count` is set to 0.
 * @param slots The output slots, allocated and freed by the caller; may be null only when
 *              `slot_count` is 0.
 * @param slot_count The count of slots.
 * @returns How many slots are written, at most min(total, slot_count); records follow the
 *          registry order (Delta T algo1-5, nutation, position sources).
 * @note Explicit identity values are stable within a major and start at 1 within each kind.
 *       DEFAULT (0) is never a returned identity; its resolution belongs to each operation.
 */
CELESTIAL_API uint32_t celestial_model_identities(uint32_t kind_code, uint32_t *record_count, CelestialModelIdentityRecord *slots, uint32_t slot_count);

/**
 * @brief Describe one model by the exact pair returned by celestial_model_identities.
 * @param kind_code A concrete CELESTIAL_MODEL_KIND_* value, not ALL.
 * @param identity_code A nonzero explicit value within that kind; unknown pairs fail.
 * @param buffer Caller-owned UTF-8 buffer; may be null only when capacity is zero.
 * @param capacity Available bytes, including the NUL terminator; zero queries the size.
 * @return Required bytes including NUL. Positive capacity writes at most capacity - 1
 *         payload bytes and a terminating NUL, truncating if needed.
 * @note Read the error kind after sizing or filling; zero required bytes signals failure.
 */
CELESTIAL_API uint32_t celestial_model_identity_text(uint32_t kind_code, uint32_t identity_code, char *buffer, uint32_t capacity);

/**
 * @brief Describe an operation's source, input policy and model use.
 * @param operation_code A CELESTIAL_OPERATION_* code. Target operations describe TT inputs;
 *                       HOUSES, CHART, DELTA_T and TOPOCENTRIC describe operation-specific model use.
 *                       Unknown operations fail. Model identity text uses celestial_model_identity_text.
 * @param subject_code Target operations require one CELESTIAL_TARGET_* code (not ALL).
 *                     HOUSES, CHART, DELTA_T, TOPOCENTRIC, APPARENT_DIAMETER and RISE_SET require
 *                     CELESTIAL_TARGET_ALL for their common policy.
 *                     Unknown or inapplicable subjects fail. Use kind/identity pairs with
 *                     celestial_model_identity_text to describe individual models.
 * @param buffer Caller-owned UTF-8 buffer; may be null only when capacity is zero.
 * @param capacity Available bytes, including the NUL terminator; zero queries the size.
 * @returns Required bytes including NUL, or zero on failure. Positive capacity writes
 *          at most capacity - 1 payload bytes and a terminating NUL, truncating if needed.
 * @note Coordinate descriptions name origin, frame, units and corrections. Model-use descriptions
 *       name source/version, status and role. Validation owners are cited separately;
 *       coordinate validity does not establish accuracy or physical plausibility.
 */
CELESTIAL_API uint32_t celestial_capability_text(uint32_t operation_code, uint32_t subject_code, char *buffer, uint32_t capacity);


/* ---------- Independent Position and House Queries ---------- */


/** @brief One selected target's apparent geocentric position in the true ecliptic of date. */
typedef struct CelestialPositionRecord {
  uint32_t target_code;    /* A CELESTIAL_TARGET_* code; records follow the caller's target order. */
  uint32_t present_fields; /* CELESTIAL_PRESENT_LATITUDE is set; DISTANCE marks distance_au. */
  double longitude_deg;    /* In [0, 360). */
  double latitude_deg;
  double distance_au;      /* Present for Sun, Moon, planets and Pluto; absent (unused storage) for nodes. */
  uint32_t source_code;    /* The resolved CELESTIAL_POSITION_SOURCE_* identity. */
} CelestialPositionRecord;

/** @brief One selected target's apparent geocentric equatorial position of date. */
typedef struct CelestialEquatorialPositionRecord {
  uint32_t target_code;       /* A CELESTIAL_TARGET_* code; records follow the caller's target order. */
  uint32_t present_fields;    /* CELESTIAL_PRESENT_LATITUDE marks declination; DISTANCE marks distance_au. */
  double right_ascension_deg; /* In [0, 360). */
  double declination_deg;     /* In [-90, 90]. */
  double distance_au;         /* Absent for mathematical nodes. */
  uint32_t source_code;       /* The resolved CELESTIAL_POSITION_SOURCE_* identity. */
} CelestialEquatorialPositionRecord;

/** @brief Independent house geometry with resolved explicit model identities. */
typedef struct CelestialHouseQueryResult {
  bool valid;                       /* false on failure; the payload and padding then have no contract. */
  uint32_t house_system_code;
  uint32_t delta_t_identity_code;   /* A CELESTIAL_DELTA_T_MODEL_* value, never DEFAULT. */
  uint32_t nutation_identity_code;  /* A CELESTIAL_NUTATION_MODEL_* value, never DEFAULT. */
  double jd_ut1;
  double jde_tt;
  CelestialChartHouses houses;
} CelestialHouseQueryResult;

/**
 * @brief Selected-target apparent geocentric positions at one JDE(TT) instant.
 * @param target_codes The caller's selection: an array of CELESTIAL_TARGET_* codes, allocated and
 *                     freed by the caller; must not be null. Output records follow this order.
 * @param target_count The selection size; must be positive, with no duplicated target.
 * @param jde_tt A finite JDE(TT). Each target's provider window applies (Pluto and the nodes
 *               publish one; see celestial_capabilities); no rate stencil is evaluated, so the
 *               snapshot joint window and the rate reach do not constrain this query.
 * @param record_count Where the total count of records is written. Must not be null.
 *                     On every failure `*record_count` is set to 0.
 * @param slots The output slots, allocated and freed by the caller; may be null only when
 *              `slot_count` is 0 (a count-only pass).
 * @param slot_count The count of slots.
 * @returns How many slots are written, at most min(total, slot_count).
 * @note One failed target fails the whole query: no partial list is ever returned, and the
 *       legal empty outcome never occurs (target_count is positive). A subset query may succeed
 *       where a complete snapshot would reject an excluded target's window.
 */
CELESTIAL_API uint32_t celestial_positions(const uint32_t *target_codes, uint32_t target_count, double jde_tt, uint32_t *record_count, CelestialPositionRecord *slots, uint32_t slot_count);

/**
 * @brief Selected-target geocentric apparent RA/Dec at JDE(TT), in caller order.
 * @param target_codes A non-null, nonempty selection of distinct CELESTIAL_TARGET_* values.
 * @param target_count The number of selected targets.
 * @param jde_tt Finite JDE(TT); declared provider windows apply independently to each target.
 * @param record_count Non-null total-count output, set to zero on failure.
 * @param slots Caller-owned output, null only when slot_count is zero.
 * @param slot_count Output capacity in records.
 * @return Number written, at most min(total, slot_count); a failed target fails the whole query.
 * @note Fixed IAU 1980 longitude nutation and true obliquity; no rate, civil or house evaluation.
 *       Coordinate validity does not establish accuracy or physical plausibility at remote epochs.
 */
CELESTIAL_API uint32_t celestial_equatorial_positions(const uint32_t *target_codes, uint32_t target_count, double jde_tt, uint32_t *record_count, CelestialEquatorialPositionRecord *slots, uint32_t slot_count);

/**
 * @brief House geometry at a civil instant, independent of any body evaluation.
 * @param year Gregorian civil year in [1885, 2100) — the same civil contract as the snapshot.
 * @param month Gregorian month in [1, 12].
 * @param day A valid day of the Gregorian month.
 * @param fraction Finite fraction of the civil day in [0, 1); inserted leap seconds are outside the input.
 * @param civil_scale_code CELESTIAL_CIVIL_SCALE_UTC (from 1972-01-01) or CELESTIAL_CIVIL_SCALE_UT1.
 * @param delta_t_model_code A CELESTIAL_DELTA_T_MODEL_* selector; DEFAULT resolves to the core default.
 * @param nutation_model_code A CELESTIAL_NUTATION_MODEL_* selector; DEFAULT resolves to the
 *                            house operation's default.
 * @param latitude_deg North-positive latitude in (-90, 90).
 * @param longitude_deg East-positive longitude in [-180, 180].
 * @param house_system_code A CELESTIAL_HOUSE_SYSTEM_* code; Placidus rejects polar geometry, and
 *                          every system rejects an Ascendant direction unresolved at round-off.
 * @returns A CelestialHouseQueryResult by value. On failure valid is false; read
 *          celestial_last_error_kind and celestial_last_error for the cause. Invalid payload
 *          and padding bytes have no contract. There is no partial result.
 * @note The shared civil admission policy requires derived JDE(TT) < 2464328.5 for Algo4.
 *       No chart joint target/rate window applies; conversion and geometric failures remain possible.
 *       The result records the resolved Delta T and nutation identities.
 */
CELESTIAL_API CelestialHouseQueryResult celestial_house_query(int32_t year, uint32_t month, uint32_t day, double fraction, uint32_t civil_scale_code, uint32_t delta_t_model_code, uint32_t nutation_model_code, double latitude_deg, double longitude_deg, uint32_t house_system_code);

/** @brief The adopted civil-house admission policy, separate from geometric solvability. */
typedef struct CelestialCivilHouseCapability {
  bool valid;
  uint32_t status_code; /* CELESTIAL_STATUS_IMPLEMENTATION_WINDOW. */
  int32_t civil_start_year; /* Inclusive. */
  int32_t civil_end_year_exclusive; /* Exclusive. */
  uint32_t civil_scale_mask; /* Bit CELESTIAL_CIVIL_SCALE_* is set for an allowed scale. */
  int32_t utc_start_year;
  uint32_t utc_start_month;
  uint32_t utc_start_day;
  uint32_t delta_t_identity_code; /* Resolved CELESTIAL_DELTA_T_MODEL_* value, never DEFAULT. */
  bool has_derived_tt_cutoff; /* Whether the selected model constrains this civil policy's derived TT. */
  double derived_tt_end_jde_tt; /* Exclusive; meaningful only when has_derived_tt_cutoff. */
} CelestialCivilHouseCapability;

/**
 * @brief Describe the civil-house policy for one selected Delta T model.
 * @param delta_t_model_code A CELESTIAL_DELTA_T_MODEL_* selector; DEFAULT resolves to the core default.
 * @return Policy facts and resolved model identity; invalid on an unknown selector.
 * @note The policy is [1885, 2100), with UTC from 1972-01-01 and an exclusive derived-TT
 *       cutoff of 2464328.5 for Algo4 only. Admission does not promise geometric success.
 *       There is no chart target/rate window here; this is not a numeric TT house-domain record.
 */
CELESTIAL_API CelestialCivilHouseCapability celestial_house_capability(uint32_t delta_t_model_code);

/* ---------- Topocentric Observer Queries ---------- */

#define CELESTIAL_REFRACTION_NONE        UINT32_C(0)
#define CELESTIAL_REFRACTION_BENNETT     UINT32_C(1)
#define CELESTIAL_REFRACTION_SAEMUNDSSON UINT32_C(2)

#define CELESTIAL_PRESENT_RIGHT_ASCENSION   UINT32_C(4)
#define CELESTIAL_PRESENT_AZIMUTH           UINT32_C(8)
#define CELESTIAL_PRESENT_APPARENT_ALTITUDE UINT32_C(16)

/** @brief One observer-relative centre position; consume payload only when valid is true. */
typedef struct CelestialTopocentricPosition {
  bool valid;
  uint32_t target_code;
  uint32_t source_code;          /* Resolved CELESTIAL_POSITION_SOURCE_* identity. */
  uint32_t delta_t_identity_code; /* Resolved CELESTIAL_DELTA_T_MODEL_* identity, never DEFAULT. */
  uint32_t present_fields;       /* Only RIGHT_ASCENSION, AZIMUTH and APPARENT_ALTITUDE; absent storage is unused. */
  double jd_ut1;
  double jde_tt;
  double right_ascension_deg;    /* Present in [0, 360) unless the equatorial projection is unresolved. */
  double declination_deg;        /* Required, in [-90, 90]. */
  double distance_au;            /* Required finite positive observer-to-body distance. */
  double altitude_deg;           /* Required geometric centre altitude, in [-90, 90]. */
  double azimuth_deg;            /* Present north-zero/east-positive in [0, 360); absent at exact geographic poles or an unresolved horizontal projection. */
  double apparent_altitude_deg;  /* Optional refraction result; Saemundsson's lower endpoint permits -1e-9 degrees. */
} CelestialTopocentricPosition;

/**
 * @brief Observe the Sun, Moon or one planet from a fixed WGS84 geodetic site.
 * @param target_code A physical CELESTIAL_TARGET_* value; lunar nodes are rejected.
 * @param year Gregorian year in [1, 32767]; resolved UT1/TT years must also be >= 1,
 *        and resolved dates and time shifts must stay representable. No chart civil-year limits
 *        or extra time margins for numerical rates apply.
 * @param month Gregorian month in [1, 12].
 * @param day Valid Gregorian day before chrono field narrowing.
 * @param fraction Finite civil-day fraction in [0, 1), excluding inserted leap seconds.
 * @param civil_scale_code UTC from 1972-01-01, or explicitly labelled UT1.
 * @param delta_t_model_code A CELESTIAL_DELTA_T_MODEL_* selector; its own model guards apply.
 * @param latitude_deg North-positive geodetic latitude in [-90, 90].
 * @param longitude_deg East-positive longitude in [-180, 180].
 * @param elevation_m Finite ellipsoidal height in metres, not geoid height; must be greater than
 *        -a(1-f)^2 (about -6335439.3 m), with WGS84 semi-major axis a and flattening f.
 * @param refraction_code NONE (default-off policy), BENNETT or SAEMUNDSSON.
 * @param temperature_c Temperature in [-90, 60] C when refraction is enabled; otherwise unused.
 * @param pressure_hpa Pressure in [300, 1100] hPa when refraction is enabled; otherwise unused.
 * @return Result by value with optional direction/refraction fields; valid is false on failure.
 * @note Provider position domains apply. UTC-derived UT1 is modelled, not observed DUT1.
 *       Fixed IAU1980 axes; no added diurnal aberration, polar motion or observer light-time solve.
 *       Unsupported refraction altitude leaves only that field absent. Undefined azimuth/RA does
 *       not erase meaningful altitude, declination or distance. The query reports a computation error
 *       if it cannot resolve the observer-to-body separation at floating-point precision.
 *       Read celestial_last_error_kind/message on failure; invalid payload has no contract.
 */
CELESTIAL_API CelestialTopocentricPosition celestial_topocentric_position(uint32_t target_code, int32_t year, uint32_t month, uint32_t day, double fraction, uint32_t civil_scale_code, uint32_t delta_t_model_code, double latitude_deg, double longitude_deg, double elevation_m, uint32_t refraction_code, double temperature_c, double pressure_hpa);

/* ---------- Apparent Angular Diameters ---------- */

#define CELESTIAL_DIAMETER_CENTRE_GEOCENTRIC  UINT32_C(0)
#define CELESTIAL_DIAMETER_CENTRE_TOPOCENTRIC UINT32_C(1)

#define CELESTIAL_RADIUS_DEFINITION_IAU_2015_SOLAR_NOMINAL   UINT32_C(1)
#define CELESTIAL_RADIUS_DEFINITION_JPL_SSD_SATELLITE_MEAN   UINT32_C(2)
#define CELESTIAL_RADIUS_DEFINITION_JPL_SSD_PLANET_EQUATORIAL UINT32_C(3)

/** @brief A full spherical disk diameter; every payload field is required when valid is true. */
typedef struct CelestialApparentDiameter {
  bool valid;
  uint32_t target_code;
  uint32_t centre_code;             /* CELESTIAL_DIAMETER_CENTRE_* selection. */
  uint32_t source_code;             /* Resolved CELESTIAL_POSITION_SOURCE_* identity. */
  uint32_t radius_definition_code;  /* CELESTIAL_RADIUS_DEFINITION_* source and convention. */
  uint32_t delta_t_identity_code;   /* Resolved Delta T identity, never DEFAULT. */
  double jd_ut1;
  double jde_tt;
  double radius_km;
  double distance_au;               /* Actual provider/observer distance used, greater than the radius. */
  double diameter_arcsec;           /* Finite and strictly between 0 and 648000. */
} CelestialApparentDiameter;

/**
 * @brief Return 2 asin(radius/distance) for the Sun, Moon or one planet, in arcseconds.
 * @param target_code Physical CELESTIAL_TARGET_*; lunar nodes are rejected.
 * @param year Gregorian year in [1, 32767]; resolved times must remain representable.
 * @param month Gregorian month in [1, 12].
 * @param day Valid Gregorian day before chrono field narrowing.
 * @param fraction Finite civil-day fraction in [0, 1), excluding inserted leap seconds.
 * @param civil_scale_code Explicit UTC (from 1972-01-01) or UT1.
 * @param delta_t_model_code Delta T selector; its own model guards apply.
 * @param centre_code GEOCENTRIC or TOPOCENTRIC; only TOPOCENTRIC reads the site fields.
 * @param latitude_deg WGS84 geodetic latitude in [-90, 90], unused for GEOCENTRIC.
 * @param longitude_deg East longitude in [-180, 180], unused for GEOCENTRIC.
 * @param elevation_m Ellipsoidal height in metres, with the observer query's height limits; unused for GEOCENTRIC.
 * @return Disk size by value and its radius/distance/time/source identities, or valid=false on failure.
 * @note Uses existing provider distance and optional observer translation, without a new light-time solve.
 *       Solar radius is nominal, lunar radius mean, planetary radius equatorial; Saturn excludes rings.
 *       Provider position domains apply without a chart/rate window. A resolved observer inside the
 *       target is invalid input; unresolved geometry is a computation error. Read last_error_kind/message.
 */
CELESTIAL_API CelestialApparentDiameter celestial_apparent_diameter(uint32_t target_code, int32_t year, uint32_t month, uint32_t day, double fraction, uint32_t civil_scale_code, uint32_t delta_t_model_code, uint32_t centre_code, double latitude_deg, double longitude_deg, double elevation_m);


/* ---------- Rise, Transit and Set ---------- */

#define CELESTIAL_PRESENT_RISE    UINT32_C(32)
#define CELESTIAL_PRESENT_TRANSIT UINT32_C(64)
#define CELESTIAL_PRESENT_SET     UINT32_C(128)

#define CELESTIAL_RISE_SET_POLAR_NONE  UINT32_C(0)
#define CELESTIAL_RISE_SET_POLAR_DAY   UINT32_C(1)
#define CELESTIAL_RISE_SET_POLAR_NIGHT UINT32_C(2)

/** @brief Solar events around the selected local transit, with the supplied geocentric altitude. */
typedef struct CelestialSolarRiseSet {
  bool valid;
  uint32_t source_code;            /* CELESTIAL_POSITION_SOURCE_* */
  uint32_t delta_t_identity_code;  /* CELESTIAL_DELTA_T_MODEL_* */
  uint32_t nutation_identity_code; /* CELESTIAL_NUTATION_MODEL_* */
  uint32_t present_fields;         /* CELESTIAL_PRESENT_RISE/TRANSIT/SET; absent event slots are zero. */
  uint32_t polar_code;             /* CELESTIAL_RISE_SET_POLAR_*; DAY/NIGHT have no rise or set. */
  double rise_jde_tt;
  double transit_jde_tt;
  double set_jde_tt;
  double h0_deg;
} CelestialSolarRiseSet;

/** @brief Representative lunar events in [0h,24h) UT1, with the supplied horizon atmosphere. */
typedef struct CelestialLunarRiseSet {
  bool valid;
  uint32_t source_code;            /* CELESTIAL_POSITION_SOURCE_* */
  uint32_t delta_t_identity_code;  /* CELESTIAL_DELTA_T_MODEL_* */
  uint32_t nutation_identity_code; /* CELESTIAL_NUTATION_MODEL_* */
  uint32_t refraction_code;        /* CELESTIAL_REFRACTION_* */
  uint32_t present_fields;         /* CELESTIAL_PRESENT_RISE/TRANSIT/SET; absent event slots are zero. */
  uint32_t polar_code;             /* Independent of missing transit; DAY/NIGHT have no rise or set. */
  double rise_jde_tt;
  double transit_jde_tt;
  double set_jde_tt;
  double temperature_c;
  double pressure_hpa;
} CelestialLunarRiseSet;

/** @brief Representative planetary events in [0h,24h) UT1, with the supplied topocentric altitude. */
typedef struct CelestialPlanetRiseSet {
  bool valid;
  uint32_t target_code;
  uint32_t source_code;            /* CELESTIAL_POSITION_SOURCE_* */
  uint32_t delta_t_identity_code;  /* CELESTIAL_DELTA_T_MODEL_* */
  uint32_t nutation_identity_code; /* CELESTIAL_NUTATION_MODEL_* */
  uint32_t present_fields;         /* CELESTIAL_PRESENT_RISE/TRANSIT/SET; absent event slots are zero. */
  uint32_t polar_code;             /* CELESTIAL_RISE_SET_POLAR_*; DAY/NIGHT have no rise or set. */
  double rise_jde_tt;
  double transit_jde_tt;
  double set_jde_tt;
  double h0_deg;
} CelestialPlanetRiseSet;

/**
 * @brief Return solar rise, upper transit and set around local mean noon of a UT1 date.
 * @param year Gregorian UT1 year in [1,32767]; all internal time conversions must remain supported.
 * @param month Gregorian month in [1,12].
 * @param day Valid Gregorian day.
 * @param latitude_deg Geodetic latitude in [-90,90].
 * @param longitude_deg East longitude in [-180,180]; the endpoint signs can select transits a day apart.
 * @param h0_deg Geocentric centre altitude in [-90,90]; use -50/60 for standard sunrise/set,
 *        or -6, -12, -18 for civil, nautical or astronomical twilight.
 * @return TT events by value, with position source/default Delta T/IAU1980 codes, or valid=false.
 * @note This is transit-centred: rise/set can lie outside the input date. Transit is always present
 *       on success. DAY/NIGHT mean polar day/night at h0. Read last_error_kind/message on failure.
 *       The weather-to-h0 helper sun::h0_from is available only in C++.
 */
CELESTIAL_API CelestialSolarRiseSet celestial_solar_rise_set(int32_t year, uint32_t month, uint32_t day, double latitude_deg, double longitude_deg, double h0_deg);

/**
 * @brief Return representative lunar rise, upper transit and set for one UT1 date.
 * @param year Gregorian UT1 year in [1,32767]; all internal time conversions must remain supported.
 * @param month Gregorian month in [1,12].
 * @param day Valid Gregorian day.
 * @param latitude_deg Geodetic latitude in [-90,90].
 * @param longitude_deg East longitude in [-180,180].
 * @param refraction_code BENNETT or SAEMUNDSSON; NONE is rejected.
 * @param temperature_c Finite temperature greater than -273 Celsius.
 * @param pressure_hpa Finite positive pressure in hPa.
 * @return TT events by value, polar day/night/neither and source/model codes, or valid=false.
 * @note Uses geocentric coordinates and h0 = 0.7275 * midday horizontal parallax - horizon refraction.
 *       Any event can be absent without polar day/night. Of two rises or sets, returns the later;
 *       of two transits, the earlier. A rise or set exactly at 0h UT1 belongs to neither neighbouring day.
 *       Fixed default Delta T/IAU1980; convert TT for civil display. Read last_error_kind/message on failure.
 */
CELESTIAL_API CelestialLunarRiseSet celestial_lunar_rise_set(int32_t year, uint32_t month, uint32_t day, double latitude_deg, double longitude_deg, uint32_t refraction_code, double temperature_c, double pressure_hpa);

/**
 * @brief Return representative planetary rise, upper transit and set for one UT1 date.
 * @param target_code Mercury through Pluto; Sun, Moon, nodes and unknown codes are rejected.
 * @param year Gregorian UT1 year in [1,32767]; all internal time conversions must remain supported.
 *        Provider samples must also remain inside the target's domain.
 * @param month Gregorian month in [1,12].
 * @param day Valid Gregorian day.
 * @param latitude_deg WGS84 geodetic latitude in [-90,90].
 * @param longitude_deg East longitude in [-180,180].
 * @param elevation_m Signed WGS84 ellipsoidal height in metres, subject to the observer's height limits.
 * @param h0_deg Airless topocentric centre altitude in [-90,90]; standard rise/set uses -34/60.
 * @return TT events by value, polar day/night/neither and source/model codes, or valid=false.
 * @note Parallax is already in the coordinates; standard refraction is in h0. Elevation changes the
 *       site vector, not the horizon plane. Window and representative selection match the lunar query.
 *       Every provider sample must fit its EQUATORIAL domain, including estimates and derivatives
 *       outside the day. Even if the TT equivalent of the input date's 0h UT1 is in range, other samples may not be.
 *       Fixed default Delta T/IAU1980.
 *       Read last_error_kind/message on failure.
 */
CELESTIAL_API CelestialPlanetRiseSet celestial_planet_rise_set(uint32_t target_code, int32_t year, uint32_t month, uint32_t day, double latitude_deg, double longitude_deg, double elevation_m, double h0_deg);

/* ---------- Interval Altitude Events and Observing Windows ---------- */

#define CELESTIAL_ALTITUDE_SENSE_BELOW UINT32_C(0)
#define CELESTIAL_ALTITUDE_SENSE_ABOVE UINT32_C(1)

#define CELESTIAL_ALTITUDE_RECORD_CONDITION     UINT32_C(0)
#define CELESTIAL_ALTITUDE_RECORD_EVENT         UINT32_C(1)
#define CELESTIAL_ALTITUDE_RECORD_WINDOW        UINT32_C(2)
#define CELESTIAL_ALTITUDE_RECORD_UPPER_TRANSIT UINT32_C(3)

/** @brief One physical body's centre-altitude threshold and satisfying side. */
typedef struct CelestialAltitudeCondition {
  uint32_t target_code;     /* A physical CELESTIAL_TARGET_* code: Sun, Moon or planet. */
  uint32_t sense_code;      /* CELESTIAL_ALTITUDE_SENSE_ABOVE or BELOW. */
  uint32_t refraction_code; /* Existing CELESTIAL_REFRACTION_NONE, BENNETT or SAEMUNDSSON. */
  uint32_t reserved;        /* Must be zero. */
  double level_deg;         /* Requested geometric or apparent centre altitude in degrees. */
  double temperature_c;     /* Atmospheric temperature; must be zero for REFRACTION_NONE. */
  double pressure_hpa;      /* Atmospheric pressure; must be zero for REFRACTION_NONE. */
} CelestialAltitudeCondition;

/**
 * @brief One tagged altitude/transit/window record; unused fields are zero.
 * @note CONDITION records occur first in input order, followed by EVENT records ordered by
 *       TT then condition index, then WINDOW records in time order. A transit query returns
 *       only UPPER_TRANSIT records. A condition's source/clock/level metadata apply to its events.
 */
typedef struct CelestialAltitudeRecord {
  uint32_t tag;                   /* A CELESTIAL_ALTITUDE_RECORD_* code. */
  uint32_t condition_index;       /* CONDITION/EVENT: zero-based input condition index. */
  uint32_t target_code;           /* CONDITION/UPPER_TRANSIT: physical CELESTIAL_TARGET_* code. */
  uint32_t source_code;           /* CONDITION/UPPER_TRANSIT: CELESTIAL_POSITION_SOURCE_* code. */
  uint32_t delta_t_identity_code; /* CONDITION/UPPER_TRANSIT: fixed CELESTIAL_DELTA_T_MODEL_ALGO5. */
  uint32_t refraction_code;       /* CONDITION: original CELESTIAL_REFRACTION_* convention. */
  uint32_t sense_code;            /* CONDITION: original CELESTIAL_ALTITUDE_SENSE_* value. */
  uint32_t direction_code;        /* EVENT: CELESTIAL_EVENT_DIRECTION_INCREASING or DECREASING. */
  uint32_t initially_satisfied;   /* CONDITION: 0 or 1 at start, after any crossing exactly at start. */
  uint32_t reserved;              /* Always zero. */
  double jde_tt;                  /* EVENT/UPPER_TRANSIT: reported TT; WINDOW: inclusive start. */
  double end_jde_tt;              /* WINDOW: exclusive end; positive duration. */
  double requested_level_deg;     /* CONDITION: original centre-altitude threshold. */
  double geometric_level_deg;     /* CONDITION: resolved geometric centre-altitude threshold. */
  double temperature_c;           /* CONDITION: requested weather; zero for REFRACTION_NONE. */
  double pressure_hpa;            /* CONDITION: requested weather; zero for REFRACTION_NONE. */
} CelestialAltitudeRecord;

/**
 * @brief Find centre-altitude crossings for one condition over [start,end) in JDE(TT).
 * @param condition One condition; must not be null. Geometric levels are strictly inside (-90,90).
 * @param start_jde_tt Inclusive start, within the supported calendar and position-model ranges.
 * @param end_jde_tt Exclusive end; the nonempty interval may end at the supported calendar's upper bound.
 * @param latitude_deg WGS84 geodetic latitude in [-90,90] degrees.
 * @param longitude_deg Geographic longitude in [-180,180] degrees, positive east.
 * @param elevation_m WGS84 ellipsoidal height in metres, above the observer geodetic-map floor.
 * @param record_count Required total-record output; set to zero on failure.
 * @param slots Caller-owned output storage; may be null only when slot_count is zero.
 * @param slot_count Capacity; a short fill returns the exact prefix without changing the full total.
 * @return Number written, equal to min(total,slot_count) on success. A count pass writes no slots.
 * @note Fixed ALGO5/IAU1980. Start events are included and already reflected in initially_satisfied;
 *       end events are excluded. Sampling can miss events without an error; success does not guarantee
 *       completeness. No TANGENT events are returned. Detected near contacts, failed refinement or
 *       exhausted work fail the whole query with CELESTIAL_ERROR_COMPUTATION, zero total and untouched slots.
 *       Refraction weather outside [-90,60] degrees Celsius or [300,1100] hPa is CELESTIAL_ERROR_INVALID_INPUT.
 *       Use celestial_last_error_kind to distinguish empty success.
 */
CELESTIAL_API uint32_t celestial_altitude_events(const CelestialAltitudeCondition *condition, double start_jde_tt, double end_jde_tt, double latitude_deg, double longitude_deg, double elevation_m, uint32_t *record_count, CelestialAltitudeRecord *slots, uint32_t slot_count);

/**
 * @brief Find upper meridian passages over [start,end) in JDE(TT).
 * @param target_code A physical CELESTIAL_TARGET_* code, with no altitude threshold or refraction.
 * @note Sampling limits, site, domain, count/fill and failure contracts match celestial_altitude_events.
 *       At a geographic pole, passage is relative to the supplied longitude.
 */
CELESTIAL_API uint32_t celestial_upper_transits(uint32_t target_code, double start_jde_tt, double end_jde_tt, double latitude_deg, double longitude_deg, double elevation_m, uint32_t *record_count, CelestialAltitudeRecord *slots, uint32_t slot_count);

/**
 * @brief Intersect altitude conditions and retain their detected crossings over [start,end) in JDE(TT).
 * @param conditions Input condition list; may be null only when condition_count is zero.
 * @param condition_count Number of input conditions. An empty conjunction returns the whole interval.
 * @note Site, domain, count/fill and failure contracts match celestial_altitude_events. Windows are
 *       maximal positive-duration intervals, not strict point sets at isolated equalities.
 *       Windows are reconstructed from detected crossings, with the same sampling limits.
 *       Failure in any condition fails the whole query.
 */
CELESTIAL_API uint32_t celestial_observing_windows(const CelestialAltitudeCondition *conditions, uint32_t condition_count, double start_jde_tt, double end_jde_tt, double latitude_deg, double longitude_deg, double elevation_m, uint32_t *record_count, CelestialAltitudeRecord *slots, uint32_t slot_count);

#ifdef __cplusplus
}
#endif

/* NOLINTEND(modernize-use-trailing-return-type, modernize-use-using) */

#endif /* CELESTIAL_CALENDAR_H */
