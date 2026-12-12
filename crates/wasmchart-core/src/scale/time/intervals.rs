//! Calendar intervals and d3's `tickInterval` selection.
//!
//! Each [`Interval`] is a base unit plus a step (`d3 interval.every(step)`): the
//! boundaries of the unit, keeping those whose local field is divisible by the step
//! (for example every 3rd hour of the local day, every 2nd day of the month starting
//! at the 1st, every 3rd month from January, every k-th year).
//!
//! Seconds, minutes and hours advance in real elapsed time and take their field from
//! the zone offset at each boundary, so on a fall-back day the repeated hour yields
//! two boundaries, as in d3. Days, weeks, months and years advance in local calendar
//! fields and convert back with [`local_to_utc`](super::zone::local_to_utc), so they
//! always land on local midnight.

use super::zone::{
    DAY_MS, TimeZone, days_from_civil, days_from_ymd0, local_fields, local_midnight,
};
use crate::scale::ticks::tick_step;

const SECOND: f64 = 1000.0;
const MINUTE: f64 = 60.0 * SECOND;
const HOUR: f64 = 60.0 * MINUTE;
const DAY: f64 = 24.0 * HOUR;
const WEEK: f64 = 7.0 * DAY;
const MONTH: f64 = 30.0 * DAY;
const YEAR: f64 = 365.0 * DAY;

#[derive(Debug, Clone, Copy, PartialEq)]
enum Unit {
    Milli,
    Second,
    Minute,
    Hour,
    Day,
    Week,
    Month,
    Year,
}

/// d3's `tickIntervals`: unit, step, nominal duration in ms (ascending).
const TABLE: [(Unit, i64, f64); 18] = [
    (Unit::Second, 1, SECOND),
    (Unit::Second, 5, 5.0 * SECOND),
    (Unit::Second, 15, 15.0 * SECOND),
    (Unit::Second, 30, 30.0 * SECOND),
    (Unit::Minute, 1, MINUTE),
    (Unit::Minute, 5, 5.0 * MINUTE),
    (Unit::Minute, 15, 15.0 * MINUTE),
    (Unit::Minute, 30, 30.0 * MINUTE),
    (Unit::Hour, 1, HOUR),
    (Unit::Hour, 3, 3.0 * HOUR),
    (Unit::Hour, 6, 6.0 * HOUR),
    (Unit::Hour, 12, 12.0 * HOUR),
    (Unit::Day, 1, DAY),
    (Unit::Day, 2, 2.0 * DAY),
    (Unit::Week, 1, WEEK),
    (Unit::Month, 1, MONTH),
    (Unit::Month, 3, 3.0 * MONTH),
    (Unit::Year, 1, YEAR),
];

/// A base unit and a step.
#[derive(Debug, Clone, Copy, PartialEq)]
pub(crate) struct Interval {
    unit: Unit,
    step: i64,
}

impl Interval {
    /// d3 `tickInterval(start, stop, count)` on ascending `start <= stop`. `None` when
    /// there is no usable interval (`count == 0`, non-finite step).
    pub fn pick(start: f64, stop: f64, count: usize) -> Option<Self> {
        if count == 0 {
            return None;
        }
        let n = count as f64;
        let target = (stop - start).abs() / n;
        let i = TABLE
            .iter()
            .position(|e| e.2 > target)
            .unwrap_or(TABLE.len());
        if i == TABLE.len() {
            let step = tick_step(start / YEAR, stop / YEAR, n);
            Self::every(Unit::Year, step)
        } else if i > 0 {
            let (a, b) = (TABLE[i - 1], TABLE[i]);
            let (unit, step, _) = if target / a.2 < b.2 / target { a } else { b };
            Some(Self { unit, step })
        } else {
            Self::every(Unit::Milli, tick_step(start, stop, n).max(1.0))
        }
    }

    /// d3 `interval.every(step)` for the units that need a computed step.
    fn every(unit: Unit, step: f64) -> Option<Self> {
        let step = step.floor();
        (step.is_finite() && step > 0.0).then_some(Self {
            unit,
            step: step as i64,
        })
    }

    /// The boundary of the base unit at or before `t` (ignoring the step filter).
    fn floor_base<Z: TimeZone>(&self, zone: &Z, t: f64) -> f64 {
        let local_floor = |unit: f64| {
            let local = t + zone.offset_ms(t);
            t - (local - (local / unit).floor() * unit)
        };
        match self.unit {
            Unit::Milli => (t / self.step as f64).floor() * self.step as f64,
            Unit::Second => local_floor(SECOND),
            Unit::Minute => local_floor(MINUTE),
            Unit::Hour => local_floor(HOUR),
            Unit::Day => local_midnight(zone, local_days(zone, t)),
            Unit::Week => {
                let f = local_fields(zone, t);
                local_midnight(zone, local_days(zone, t) - f.weekday)
            }
            Unit::Month => {
                let f = local_fields(zone, t);
                local_midnight(zone, days_from_civil(f.year, f.month, 1))
            }
            Unit::Year => {
                let f = local_fields(zone, t);
                let year = f.year.div_euclid(self.step) * self.step;
                local_midnight(zone, days_from_civil(year, 1, 1))
            }
        }
    }

    /// The base boundary after the boundary `b`.
    fn next_base<Z: TimeZone>(&self, zone: &Z, b: f64) -> f64 {
        match self.unit {
            Unit::Milli => b + self.step as f64,
            Unit::Second => b + SECOND,
            Unit::Minute => b + MINUTE,
            Unit::Hour => b + HOUR,
            Unit::Day => local_midnight(zone, local_days(zone, b) + 1),
            Unit::Week => local_midnight(zone, local_days(zone, b) + 7),
            Unit::Month => {
                let f = local_fields(zone, b);
                local_midnight(zone, days_from_ymd0(f.year, f.month, 1))
            }
            Unit::Year => {
                let f = local_fields(zone, b);
                local_midnight(zone, days_from_civil(f.year + self.step, 1, 1))
            }
        }
    }

    /// Whether the boundary `b` passes the step filter.
    fn keeps<Z: TimeZone>(&self, zone: &Z, b: f64) -> bool {
        if self.step == 1 {
            return true;
        }
        let f = local_fields(zone, b);
        match self.unit {
            Unit::Second => f.second % self.step == 0,
            Unit::Minute => f.minute % self.step == 0,
            Unit::Hour => f.hour % self.step == 0,
            Unit::Day => (f.day - 1) % self.step == 0,
            Unit::Month => (f.month - 1) % self.step == 0,
            // Milli and Year apply the step in `floor_base`/`next_base`; Week has step 1.
            Unit::Milli | Unit::Week | Unit::Year => true,
        }
    }

    /// Next boundary after `t` that passes the filter.
    fn next<Z: TimeZone>(&self, zone: &Z, t: f64) -> f64 {
        let mut b = self.next_base(zone, t);
        while !self.keeps(zone, b) {
            b = self.next_base(zone, b);
        }
        b
    }

    /// Latest boundary at or before `t` (d3 `interval.floor`).
    pub fn floor<Z: TimeZone>(&self, zone: &Z, t: f64) -> f64 {
        let mut b = self.floor_base(zone, t);
        while !self.keeps(zone, b) {
            b = self.floor_base(zone, b - 1.0);
        }
        b
    }

    /// Earliest boundary at or after `t` (d3 `interval.ceil`).
    pub fn ceil<Z: TimeZone>(&self, zone: &Z, t: f64) -> f64 {
        let f = self.floor(zone, t);
        if f == t { t } else { self.next(zone, f) }
    }

    /// Boundaries in `[start, stop]`, ascending.
    pub fn range<Z: TimeZone>(&self, zone: &Z, start: f64, stop: f64) -> Vec<f64> {
        let mut out = Vec::new();
        let mut t = self.ceil(zone, start);
        while t <= stop {
            out.push(t);
            let next = self.next(zone, t);
            if next <= t {
                break;
            }
            t = next;
        }
        out
    }
}

/// Day count of the local date of the UTC instant `t`.
fn local_days<Z: TimeZone>(zone: &Z, t: f64) -> i64 {
    ((t + zone.offset_ms(t)).floor() as i64).div_euclid(DAY_MS)
}
