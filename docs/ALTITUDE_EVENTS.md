# Interval altitude events and observing windows

Use these queries to find topocentric centre-altitude crossings in a half-open TT interval,
upper meridian passages, or the times when several altitude conditions hold together.
They support the Sun, Moon, Mercury, Venus, Mars, Jupiter, Saturn, Uranus, Neptune and Pluto.
Mathematical lunar nodes are not physical targets.

The search samples the interval and refines detected crossings. It can miss events without
reporting an error, especially near grazing contacts or closely spaced crossings. A successful
result, including an empty one, does not guarantee that every event was found.

## Python

This example asks when Mars is above 20° and the Sun is below −18°. The site uses WGS84
latitude and east-positive longitude in degrees, with ellipsoidal height in metres.
The interval endpoints are JDE(TT) day numbers; see [time and result meaning](#time-levels-and-result-meaning).

```python
from celestial_calendar import (
  AltitudeCondition,
  AltitudeSense,
  GeometricLevel,
  Observer,
  Target,
  observing_windows,
)

conditions = (
  AltitudeCondition(Target.MARS, GeometricLevel(20.0), AltitudeSense.ABOVE),
  AltitudeCondition(Target.SUN, GeometricLevel(-18.0), AltitudeSense.BELOW),
)
result = observing_windows(conditions, 2451545.0, 2451545.25, Observer(0.0, 95.0, 0.0))
assert len(result.conditions) == 2
for window in result.windows:
  print(window.start_jde_tt, window.end_jde_tt)
```

`altitude_events(condition, start_jde_tt, end_jde_tt, observer)` takes one condition and
returns its state in `result.condition` and its events in `result.events`.
`result.condition.initially_satisfied` says whether the condition holds at the start.
`upper_transits(target, start_jde_tt, end_jde_tt, observer)`
takes a physical target without a level or weather and returns a tuple of `UpperTransit` values.
`observing_windows` accepts a condition collection. Its `result.conditions` gives each
condition's state in input order, `result.events` lists their detected crossings, and
`result.windows` gives intervals when all conditions hold. States and events are returned
even when there are no windows. Values are frozen dataclasses and tuples.

For an apparent threshold, replace `GeometricLevel(20.0)` with
`RefractedLevel(20.0, RefractionParams(RefractionModel.BENNETT))`, importing those types
from `celestial_calendar`. `SAEMUNDSSON` is also supported. Weather defaults are 15°C and
1013.25 hPa; specify temperature and pressure in `RefractionParams` to change them.

## JavaScript and TypeScript

```js
import { init, observer } from "@0xf3cd/celestial";

await init();
const site = { latitudeDeg: 0, longitudeDeg: 95, elevationM: 0 };
const result = observer.observingWindows([
  { target: "mars", level: { kind: "geometric", altitudeDeg: 20 }, sense: "above" },
  { target: "sun", level: { kind: "geometric", altitudeDeg: -18 }, sense: "below" },
], 2451545, 2451545.25, site);
if (result.conditions.length !== 2) throw new Error("missing condition state");
for (const window of result.windows) console.log(window.startJdeTt, window.endJdeTt);
```

`observer.altitudeEvents(condition, startJdeTt, endJdeTt, site)` and
`observer.upperTransits(target, startJdeTt, endJdeTt, site)` have the corresponding single-query
shapes. TypeScript uses `GeometricLevel | RefractedLevel` and readonly result collections.
For refraction, use a level such as
`{ kind: "refracted", altitudeDeg: 20, refraction: { model: "bennett" } }`.
Set `temperatureC` and `pressureHpa` inside `refraction` to change the weather;
they default to 15°C and 1013.25 hPa.
A geometric level cannot carry refraction fields. Returned objects, nested conditions and arrays
are frozen copies, independent of later queries, mutable inputs and WASM memory growth.

## C++

Include `altitude_events.hpp`; the functions and condition types belong to `astro::observer`.
The C++ functions take the site first.
Angles use `toolbox::AngleDeg`; elevation uses `toolbox::DistanceKm`, in kilometres.
C, Python and JavaScript take elevation in metres. The equivalent program is:

```cpp
#include <array>
#include <cassert>
#include "altitude_events.hpp"

auto main() -> int {
  using namespace astro;
  const observer::Observer site {
    .location = { .latitude = toolbox::AngleDeg { 0.0 }, .longitude = toolbox::AngleDeg { 95.0 } },
    .elevation = toolbox::DistanceKm { 0.0 },
  };
  const std::array conditions {
    observer::AltitudeCondition {
      .target = ephemeris::Target::MARS,
      .level = observer::GeometricLevel { .altitude = toolbox::AngleDeg { 20.0 } },
      .sense = observer::AltitudeSense::ABOVE,
    },
    observer::AltitudeCondition {
      .target = ephemeris::Target::SUN,
      .level = observer::GeometricLevel { .altitude = toolbox::AngleDeg { -18.0 } },
      .sense = observer::AltitudeSense::BELOW,
    },
  };
  const auto result = observer::observing_windows(site, conditions, 2451545.0, 2451545.25);
  assert(result.conditions.size() == 2);
  for (const auto& window : result.windows) {
    assert(window.start_jde_tt < window.end_jde_tt);
  }
}
```

The other functions are `altitude_events(site, condition, start_jde_tt, end_jde_tt)` and
`upper_transits(site, target, start_jde_tt, end_jde_tt)`. `AltitudeLevel` is a variant of
`GeometricLevel` and `RefractedLevel`; a geometric level takes no weather fields. Condition states and
transits identify the position model and fixed Delta T model. The [daily rise/set bindings](RISE_SET.md)
return representative-event summaries rather than interval lists.

<a id="time-levels-and-result-meaning"></a>
## Time, levels and result meaning

- Times are **JDE(TT)**, not JD(UT1), civil UTC or local clock fields. The site is fixed throughout
  the query. The computation uses fixed ALGO5 TT-to-UT1 conversion and IAU 1980 nutation.
  See [civil-clock display](#sunrise-twilight-and-civil-clock-display) to convert returned times.
- Intervals are `[start,end)`: start events are included, end events excluded. `initially_satisfied`
  (JavaScript `initiallySatisfied`) already reflects any crossing exactly at start; do not apply those events twice.
- Events are chronological, with condition index breaking equal-time ties. The direction is
  increasing/decreasing **altitude**, irrespective of the condition's above/below sense.
  Altitude queries return crossings only, not tangent contacts.
- Windows are maximal positive-duration intervals reconstructed from the initial condition states and detected
  crossings. An isolated equality does not split a window. Crossings at the same time are applied
  together; a crossing that leaves the combined condition unchanged does not split a window.
  Missed events can change the reconstructed windows.
  With no conditions, the whole interval is returned as one window.
- Event `condition_index`/`conditionIndex` selects its state in `result.conditions` (or
  `result.condition` for a single altitude query). Transit records carry their own target,
  position source and Delta T model.
- Thresholds refer to topocentric body centres: parallax is already included in the coordinates,
  with no solar/lunar limb correction or additional geocentric-parallax offset.
  Geometric levels must be strictly inside `(−90°,90°)`. For an apparent threshold, the selected
  refraction model converts it to a geometric level.
  Supported weather is `[−90,60]°C` and `[300,1100] hPa`; values outside these ranges are invalid input.
- At an exact geographic pole, upper passage uses the meridian defined by the supplied longitude.

Bennett accepts apparent inputs from 0° to 90° when subtracting its refraction gives a geometric level below 90°.
Saemundsson accepts apparent inputs from 0° through the apparent altitude at 90° geometric,
computed using the selected weather. Unattainable thresholds are invalid input.

<a id="sunrise-twilight-and-civil-clock-display"></a>
## Sunrise, twilight and civil-clock display

The conventional Sun thresholds are geometric centre altitudes. Civil, nautical and astronomical
twilight use −6°, −12° and −18°. An approximate upper-limb sunrise/sunset convention uses −50′
(`-50.0 / 60.0` degrees), combining 34′ of standard horizon refraction with a fixed 16′ solar
semidiameter, as in Meeus Chapter 15 and the existing
[`rise_set::sun` constants](../src/astro/rise_set.hpp). Pass that combined threshold as a
`GeometricLevel`; applying a refraction model again would count the atmospheric correction twice.
These conventions assume an unobstructed horizon and do not model terrain, horizon dip or a
changing solar semidiameter. A lunar geocentric rise/set threshold already contains
parallax, refraction and limb terms and must not be applied unchanged to this topocentric direction.

Convert each civil boundary to TT separately. This example searches between two UTC midnights
and converts the returned TT moments back to UTC for display at a fixed UTC+08:00 offset.
`CivilDateTime.fraction` is a fraction of the day, with 0.0 denoting midnight:

```python
from datetime import datetime, timedelta, timezone

from celestial_calendar import (
  AltitudeCondition,
  AltitudeSense,
  CivilDateTime,
  GeometricLevel,
  Observer,
  Target,
  altitude_events,
  jde_to_utc,
  utc_to_jde,
)

start = utc_to_jde(CivilDateTime(2026, 11, 7, 0.0))
end = utc_to_jde(CivilDateTime(2026, 11, 8, 0.0))
condition = AltitudeCondition(Target.SUN, GeometricLevel(-6.0), AltitudeSense.ABOVE)
result = altitude_events(condition, start, end, Observer(30.0, -77.0, 0.0))
assert len(result.events) == 2
for event in result.events:
  utc = jde_to_utc(event.jde_tt)
  instant = datetime(utc.year, utc.month, utc.day, tzinfo=timezone.utc) + timedelta(days=utc.fraction)
  print(event.direction.value, instant.astimezone(timezone(timedelta(hours=8))).isoformat())
```

For a named local time zone, resolve its two local civil boundaries independently and convert
each to UTC before calling `utc_to_jde`. Daylight-saving changes and leap seconds mean a civil
day need not span exactly one TT day. The fixed-offset conversion above changes only the display;
the search and returned event times remain TT. See [UTC conversion rules](UTC_CONVERSIONS.md).

## Supported times and bounded work

The calendar accepts `[1867522.5,13689325.5)` in JDE(TT), from 401-01-01 up to,
but not including, 32768-01-01; an interval may end at the exclusive upper bound. The selected position models
can narrow this range. Pluto requires `[2409543.5,2488069.5)`, from 1885-01-02 up to,
but not including, 2100-01-01. Selecting other bodies does not inherit Pluto's domain.
Samples stay inside the selected model and calendar
domains even when the query ends at an exclusive upper bound. These input ranges do not
establish accuracy at distant epochs or guarantee successful computation.

Samples are `2^-7` TT day (11.25 minutes) apart. Short events can fall between them.
Detected crossings are refined, with neighbouring samples fixed independently of query
endpoints. At exact equality, the body counts as below the threshold. A reported crossing
is the final bracket's right endpoint, sampled on the new side; the returned state changes there.
The grid and residual formulas are documented in [`altitude_events.hpp`](../src/astro/altitude_events.hpp).

Each query shares these fixed work limits across all conditions, time conversions,
refraction inversions and event searches:

| Limit | Value |
|---|---:|
| Total evaluations | 8,192 |
| Extrema and crossing brackets refined | 2,048 |
| Input conditions | 2,048 |
| Event time resolution | `2^-20` TT day (about 0.0824 second) |
| Inverse-level resolution | `2^-30` degree |

These are work and refinement resolutions, **not physical accuracy bounds**. Sampling costs
about 128 evaluations per TT day per condition, before neighbour, extremum, inverse and root work.
There is no guaranteed successful span or condition count below these ceilings: an ordinary long
interval may exhaust work, and a short near-contact may fail. The resolutions are not relaxed
to make a query fit. Python limits result storage to 64 MiB;
JavaScript limits caller-owned WASM buffers to 16 MiB. Their condition collections are bounded
before native execution.

## Failures and error types

A detected extremum too close to the threshold fails as an unresolved near contact.
The implementation uses an empirical dimensionless residual limit of `2^-24`, not a physical
error bound. At a jump in the ALGO5 Delta T model's output, if the sampled sides differ across the jump,
the query fails rather than reporting a crossing there.

Detected numerical ambiguity, failed refinement or exhausted work fails the **whole query**,
including any window intersection. A known false condition does not permit skipping another failing
condition. Failure never returns a partial result. Undetected events can still produce a
successful result; there is no completeness flag or automatic warning for that case.

Input checks report malformed/out-of-domain values as `std::invalid_argument` in C++, `ValueError` in Python and
`RangeError` in JavaScript; wrong high-level types/shapes use `TypeError`. Unresolved numerical work
throws `std::runtime_error` in C++ and `CelestialError` in the bindings. Binding-side resource
failures have `recorded=false`; native-reported failures have `recorded=true`. Error-kind identity
remains authoritative even if no message could be allocated.
If several aspects of a query are invalid or fail numerically, the first detected failure
determines the kind. The apparent-level range, refraction model and weather are checked before
the search. When deciding whether an apparent level can be reached requires evaluating the
refraction formula, the query can exhaust its work allowance first and report a computation
error instead of invalid input.

## C count/fill stream

The [C header](../src/shared_lib/celestial.h) declares `celestial_altitude_events`,
`celestial_upper_transits` and `celestial_observing_windows`. Conditions are 40 bytes and tagged
records are 88 bytes on the supported native64/wasm32 ABIs. The refraction codes are:
NONE/BENNETT/SAEMUNDSSON = 0/1/2.

Call with null slots and capacity zero to obtain the total. On success, a fill writes exactly
`min(total,capacity)` records, preserves the full total and leaves the tail untouched. Condition
metadata appear first in input order, followed by chronological condition-associated events,
then windows. Transit queries return only transit records and may succeed with zero records.
Every unused field is zero. All fallible computation and preparation finish before count/slot
publication.

Invalid inputs set `CELESTIAL_ERROR_INVALID_INPUT`; unresolved work sets
`CELESTIAL_ERROR_COMPUTATION`; allocation failure sets `CELESTIAL_ERROR_RESOURCE`.
Each failure leaves total zero and slots untouched. Read
`celestial_last_error_kind()` to distinguish an empty successful transit result from failure.

```c
#include <assert.h>
#include <stdint.h>
#include <stdlib.h>
#include "celestial.h"

int main(void) {
  const CelestialAltitudeCondition conditions[2] = {
    { .target_code = CELESTIAL_TARGET_MARS, .sense_code = CELESTIAL_ALTITUDE_SENSE_ABOVE,
      .refraction_code = CELESTIAL_REFRACTION_NONE, .level_deg = 20.0 },
    { .target_code = CELESTIAL_TARGET_SUN, .sense_code = CELESTIAL_ALTITUDE_SENSE_BELOW,
      .refraction_code = CELESTIAL_REFRACTION_NONE, .level_deg = -18.0 },
  };
  uint32_t total = 0;
  celestial_observing_windows(conditions, 2, 2451545.0, 2451545.25, 0.0, 95.0, 0.0, &total, NULL, 0);
  if (celestial_last_error_kind() != CELESTIAL_ERROR_NONE) return 1;
  CelestialAltitudeRecord *slots = calloc(total, sizeof(*slots));
  if (total > 0 && slots == NULL) return 1;
  const uint32_t written = celestial_observing_windows(
    conditions, 2, 2451545.0, 2451545.25, 0.0, 95.0, 0.0, &total, slots, total
  );
  if (celestial_last_error_kind() != CELESTIAL_ERROR_NONE) {
    free(slots);
    return 1;
  }
  assert(written == total);
  uint32_t windows = 0;
  for (uint32_t index = 0; index < written; ++index) {
    if (slots[index].tag == CELESTIAL_ALTITUDE_RECORD_WINDOW) {
      assert(slots[index].jde_tt < slots[index].end_jde_tt);
      ++windows;
    }
  }
  assert(windows == 1);
  free(slots);
  return 0;
}
```
