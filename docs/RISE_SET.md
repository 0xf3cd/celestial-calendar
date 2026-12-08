# Rise, transit and set

Use `solar_rise_set`, `lunar_rise_set` and `planet_rise_set` in Python,
`riseSet.solar/lunar/planet` in JavaScript, or the corresponding
`celestial_*_rise_set` C exports. Each result gives rise, upper transit and set
as Julian ephemeris day numbers on the TT scale. Missing events are `None` in
Python and `null` in JavaScript; a successful solar query always has a transit.
The separate `polar` field reports polar day, polar night or neither.

```python
from celestial_calendar import GregorianDate, GeoLocation, solar_rise_set

events = solar_rise_set(GregorianDate(2025, 6, 21), GeoLocation(69.65, 18.96))
print(events.polar.value)  # day
print(events.rise_jde_tt)  # None
```

This is polar day in Tromsø: there is no sunrise, but the result still has a
transit time. The input is a UT1 date; convert each returned TT instant before
displaying it as a clock time.

## Which date and altitude does each query use?

The threshold h0 is the altitude of the body's centre at rise and set.
Π is the Moon's horizontal parallax.

| Query | Meaning of the Gregorian UT1 date | Coordinates and rise/set altitude |
|---|---|---|
| Solar | The query picks the transit nearest 12h local mean time on this date. Rise/set may lie outside this UT1 date. | Geocentric centre; standard h0 = −50′, twilight −6°/−12°/−18°. |
| Lunar | Events in [0h,24h) UT1; [rise/set midnight exception](#missing-events-selection-and-domains). | Geocentric centre; h0 = 0.7275 Π − horizon refraction, with Π evaluated at midday. |
| Planetary | Events in [0h,24h) UT1; [rise/set midnight exception](#missing-events-selection-and-domains). | Topocentric centre from a WGS84 site, without atmospheric refraction. Standard h0 = −34′ includes horizon refraction. |

Longitude is east-positive. For the solar query, +180° and −180° can select
transits one day apart: 12h local mean time is 0h UT1 at +180° and 24h UT1 at −180°.
A UT1 date is neither a UTC-midnight boundary nor the
observer's local calendar date. To display an event, convert its TT time first,
then apply the application's time-zone rules.

Solar and planetary queries take h0 directly (`h0_deg` / `h0Deg`).
Only C++ offers `sun::h0_from` to convert solar weather parameters to h0.
Lunar queries take Bennett or Saemundsson
horizon refraction, defaulting in the bindings to Bennett at 15°C/1013.25 hPa.
Their weather domain is finite temperature > −273°C and finite positive pressure.
The lunar result echoes the model, temperature and pressure used.

Only planets take elevation, in metres above the WGS84 ellipsoid. It changes
the observer's position; no horizon-dip correction is applied. Planetary parallax
is already in the coordinates, so do not reuse the Moon's geocentric h0 formula.

## Python: display a polar-day result

```python
from datetime import datetime, timedelta, timezone
from celestial_calendar import (
  GregorianDate,
  GeoLocation,
  Observer,
  RefractionModel,
  RefractionParams,
  Target,
  jde_to_utc,
  lunar_rise_set,
  planet_rise_set,
  solar_rise_set,
)

result = solar_rise_set(GregorianDate(2025, 6, 21), GeoLocation(69.65, 18.96))
print(result.polar.value)
for label, instant in (("rise", result.rise_jde_tt), ("transit", result.transit_jde_tt), ("set", result.set_jde_tt)):
  if instant is None:
    print(label, "absent")
    continue
  utc = jde_to_utc(instant)
  clock = datetime(utc.year, utc.month, utc.day, tzinfo=timezone.utc) + timedelta(days=utc.fraction)
  # Fixed UTC+02 is the display choice for this summer example.
  print(label, clock.astimezone(timezone(timedelta(hours=2))).isoformat())

date = GregorianDate(2025, 6, 21)
location = GeoLocation(69.65, 18.96)
twilight = solar_rise_set(date, location, h0_deg=-6.0)
moon = lunar_rise_set(date, location, refraction=RefractionParams(RefractionModel.BENNETT, 10, 1000))
mars = planet_rise_set(Target.MARS, date, Observer(69.65, 18.96, 100))
print("twilight h0", twilight.h0_deg)
print("lunar pressure", moon.refraction.pressure_hpa)
print("Mars h0", mars.h0_deg)
```

The displayed result is `day`, with absent rise and set and a transit at
`2025-06-21T12:46:00.296234+02:00`. `jde_to_utc` converts each TT instant before
the application applies its display offset. The last three calls show civil
twilight (−6°), lunar weather at 10°C/1000 hPa, and Mars from a site 100 m high.
Python result dataclasses are frozen.

## JavaScript: display in UTC

```js
import { init, riseSet, time } from "@0xf3cd/celestial";
import { civilUtcToDate } from "@0xf3cd/celestial/date";

await init();
const result = riseSet.solar(
  { year: 2025, month: 6, day: 21 },
  { latitudeDeg: 69.65, longitudeDeg: 18.96 },
);
console.log(result.polar);
for (const [label, instant] of [
  ["rise", result.riseJdeTt], ["transit", result.transitJdeTt], ["set", result.setJdeTt],
]) {
  console.log(label, instant === null ? "absent" : civilUtcToDate(time.jdeToUtc(instant)).toISOString());
}

const date = { year: 2025, month: 6, day: 21 };
const location = { latitudeDeg: 69.65, longitudeDeg: 18.96 };
const twilight = riseSet.solar(date, location, { h0Deg: -6 });
const moon = riseSet.lunar(date, location, {
  refraction: { model: "bennett", temperatureC: 10, pressureHpa: 1000 },
});
const mars = riseSet.planet("mars", date, { ...location, elevationM: 100 });
console.log("twilight h0", twilight.h0Deg);
console.log("lunar pressure", moon.refraction.pressureHpa);
console.log("Mars h0", mars.h0Deg);
```

This prints the same transit instant as `2025-06-21T10:46:00.296Z`.
The `/date` helper constructs an ECMAScript `Date` from the library's civil UTC
result. Use `Intl.DateTimeFormat` with the desired time zone for local display.
The display time zone does not change the query's UT1 date or selected events.
Results and their `refraction` objects are frozen; they contain ordinary JavaScript
values rather than borrowed WASM-memory views.

The last three calls use the same altitude, weather and elevation choices as
the Python example. TypeScript distinguishes the three result types; a solar
transit is required, while a lunar or planetary transit can be `null`.

## C++

Include `rise_set.hpp` for the Sun and Moon. Both calls return `rise_set::Result`;
check each optional TT instant before converting it to a civil time:

```cpp
#include <iostream>
#include <optional>
#include "rise_set.hpp"
#include "ymd.hpp"

int main() {
  const auto date = util::to_ymd(2025, 6, 21);
  const astro::GeoLocation site {
    .latitude = astro::toolbox::AngleDeg { 69.65 },
    .longitude = astro::toolbox::AngleDeg { 18.96 },
  };
  const auto sun = astro::rise_set::sun::calculate(date, site);
  const auto moon = astro::rise_set::moon::calculate(date, site);
  const auto display = [](const char* label, const std::optional<double>& jde_tt) -> void {
    std::cout << label << ": ";
    if (not jde_tt.has_value()) {
      std::cout << "absent\n";
      return;
    }
    const auto ut1 = astro::julian_day::jde_to_ut1(*jde_tt);
    std::cout << ut1.year() << '-' << ut1.month() << '-' << ut1.day()
              << ", day fraction " << ut1.fraction() << " UT1\n";
  };
  display("sunrise", sun.rise_jde_tt);
  display("lunar transit", moon.transit_jde_tt);
}
```

The example displays UT1; use `julian_day::jde_to_utc` for UTC display within its
conversion domain. Missing events are `std::nullopt`. Inspect `result.polar`
separately for polar day, polar night or neither.

To change the threshold, pass a twilight constant such as `astro::rise_set::sun::CIVIL_TWILIGHT` (−6°)
as the third solar argument. Pass `astro::earth::refraction::Params` as the
third lunar argument to change horizon weather.

<a id="planetary-rise-set-cpp"></a>
### Planetary rise, transit and set

Include `planet_rise_set.hpp` for Mercury through Pluto. It takes an
`observer::Observer` so WGS84 height participates in parallax:

```cpp
#include "planet_rise_set.hpp"
#include "ymd.hpp"

int main() {
  const astro::observer::Observer site {
    .location = { .latitude = astro::toolbox::AngleDeg { 40.0 },
                  .longitude = astro::toolbox::AngleDeg { 0.0 } },
    .elevation = astro::toolbox::DistanceKm { 0.1 },
  };
  const auto events = astro::rise_set::planet::calculate(
    util::to_ymd(2026, 11, 7), site, astro::ephemeris::Target::MARS
  );
  if (events.rise_jde_tt.has_value()) {
    const auto rise_ut1 = astro::julian_day::jde_to_ut1(*events.rise_jde_tt);
    return rise_ut1.ymd == util::to_ymd(2026, 11, 7) ? 0 : 1;
  }
  return 0;
}
```

The result is `rise_set::Result`, with optional TT events and a `Polar` flag.
Its daily selection rules are described [below](#missing-events-selection-and-domains).
The default `STANDARD_CENTER_ALTITUDE` is −34 arcminutes, the centre/point-source
standard-refraction convention of Meeus Chapter 15, p. 101. Coordinates already
include parallax but no refraction; apply neither correction again.
No limb radius, terrain or horizon dip is added. An optional fourth argument
sets a different topocentric geometric centre altitude in [-90,90] degrees;
it does not configure weather.

The query fixes IAU1980 axes and `delta_t::DEFAULT_MODEL` (currently ALGO5),
with no per-call Delta T selector. Use `ephemeris::source_of(target)` and
`ephemeris::position_domain(target)` for the source identity and TT domain.
Invalid input or an out-of-domain sample raises `std::invalid_argument`; the error
includes the request date and underlying cause. Unresolved RA or a failed numerical
solve raises `std::runtime_error`, not an absent event.
Reference conditions and regression allowances are in
[`statistics/planet_rise_set_reference.md`](../statistics/planet_rise_set_reference.md).

## C

The standalone [C11 example](examples/rise_set/main.c) calls all three exports,
handles missing events before reading slots, and converts TT with
`celestial_jde_to_utc`. It prints UTC calendar fields and day fractions;
formatting and time zones belong to the application.

See [Building](BUILDING.md) for the shared library and header.
Each return value has a `valid` flag. On failure, read
`celestial_last_error_kind` and `celestial_last_error` before calling any other C export.
These two error readers preserve the error state. On success, test `present_fields & CELESTIAL_PRESENT_RISE`
before reading `rise_jde_tt`; use `CELESTIAL_PRESENT_TRANSIT` and
`CELESTIAL_PRESENT_SET` for the other slots. Absent slots are zero.
The example prints `Sun polar code: 1`, where 1 is `CELESTIAL_RISE_SET_POLAR_DAY`.

<a id="missing-events-selection-and-domains"></a>

## Missing events, selection and domains

With no crossings, `polar` is `day` when the body's altitude stays above the
threshold and `night` when it stays below; otherwise it is `none`.
Missing rise, set or transit alone does not establish polar day/night.
For lunar and planetary queries, if the day contains two rises or two sets,
the later one is returned; if it contains two transits, the earlier one is
returned. A rise or set exactly at 0h UT1 is returned for neither neighbouring
day.

For lists rather than one representative of each kind, use the
[interval-event queries](ALTITUDE_EVENTS.md), whose sampling can miss events.
Daily summaries are not lists of every event.

All daily queries use fixed IAU1980 nutation and the default Algo5 ΔT model.
Python reports the models in `source`, `delta_t_model` and `nutation_model`;
JavaScript uses `sourceCode`, `deltaTModel` and `nutationModel`. C capability
text (`CELESTIAL_OPERATION_RISE_SET`) and Python
`capability_text(CapabilityOperation.RISE_SET)` describe this policy.
`capability_text(CapabilityOperation.EQUATORIAL, target)` reports a body's TT domain;
in C, query `CELESTIAL_OPERATION_EQUATORIAL` with the target code.
JavaScript has no capability-query API. Pluto's position domain is
[2409543.5,2488069.5) JDE(TT): from 1885-01-02 up to, but not including, 2100-01-01.
The calculation samples both day endpoints and may evaluate transit estimates and
derivatives outside the day. Near a domain endpoint, the query can therefore fail
even if the TT equivalent of 0h UT1 is in range. For a 40°N, 0°E, zero-height
site with the default model, 1885-01-02 and 2099-12-31 are rejected,
while 1885-01-03 and 2099-12-30 succeed; other sites can differ.
A date whose samples leave a position model's domain raises Python `ValueError` or
JavaScript `RangeError`.

Gregorian input years are [1,32767], subject to time-conversion and position-model limits.
Clock display has a separate [conversion domain and historical/future UTC policy](UTC_CONVERSIONS.md).
The Python/JavaScript date adapters also have their host date-range limits.

Invalid inputs raise Python `ValueError` or JavaScript `RangeError`; wrong
binding argument types raise `TypeError`. Numerical/resource failures and
inconsistent results returned by the native library raise `CelestialError`. Missing events
are successful results, not failures.
