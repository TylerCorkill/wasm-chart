//! Time zones and civil-date arithmetic.
//!
//! A [`TimeZone`] maps a UTC instant to its offset from UTC. Core never reads the
//! system clock zone itself (it has no web dependencies, D1): the caller passes a
//! zone in. [`Utc`] is always available, [`FixedOffset`] serves tests,
//! [`NativeLocal`] reads the machine's zone through `chrono` on native builds, and the
//! wasm crate supplies `JsLocal` backed by `Date.prototype.getTimezoneOffset`.

/// A UTC offset that may change with the instant (daylight saving time).
pub trait TimeZone {
    /// Offset in milliseconds at the UTC instant `utc_ms`, so that
    /// `local = utc + offset`. East of Greenwich is positive.
    fn offset_ms(&self, utc_ms: f64) -> f64;
}

/// Coordinated Universal Time (`x: { scale: 'time', utc: true }`).
#[derive(Debug, Clone, Copy, PartialEq, Default)]
pub struct Utc;

impl TimeZone for Utc {
    fn offset_ms(&self, _utc_ms: f64) -> f64 {
        0.0
    }
}

/// A constant offset in milliseconds (no daylight saving). Used by tests.
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct FixedOffset(pub f64);

impl TimeZone for FixedOffset {
    fn offset_ms(&self, _utc_ms: f64) -> f64 {
        self.0
    }
}

/// The machine's local zone, from `chrono::Local` (native builds only; the browser
/// build injects its own zone).
#[cfg(not(target_arch = "wasm32"))]
#[derive(Debug, Clone, Copy, PartialEq, Default)]
pub struct NativeLocal;

#[cfg(not(target_arch = "wasm32"))]
impl TimeZone for NativeLocal {
    fn offset_ms(&self, utc_ms: f64) -> f64 {
        use chrono::{Offset, TimeZone as _};
        match chrono::Local.timestamp_millis_opt(utc_ms.floor() as i64) {
            chrono::LocalResult::Single(t) | chrono::LocalResult::Ambiguous(t, _) => {
                f64::from(t.offset().fix().local_minus_utc()) * 1000.0
            }
            chrono::LocalResult::None => 0.0,
        }
    }
}

pub(crate) const DAY_MS: i64 = 86_400_000;

/// Days since 1970-01-01 of a proleptic Gregorian date (Howard Hinnant's
/// `days_from_civil`). `month` is 1..=12.
pub(crate) fn days_from_civil(year: i64, month: i64, day: i64) -> i64 {
    let y = if month <= 2 { year - 1 } else { year };
    let era = y.div_euclid(400);
    let yoe = y - era * 400;
    let mp = (month + 9) % 12;
    let doy = (153 * mp + 2) / 5 + day - 1;
    let doe = yoe * 365 + yoe / 4 - yoe / 100 + doy;
    era * 146_097 + doe - 719_468
}

/// `(year, month 1..=12, day 1..=31)` of a day count since 1970-01-01
/// (Hinnant's `civil_from_days`).
pub(crate) fn civil_from_days(days: i64) -> (i64, i64, i64) {
    let z = days + 719_468;
    let era = z.div_euclid(146_097);
    let doe = z - era * 146_097;
    let yoe = (doe - doe / 1460 + doe / 36_524 - doe / 146_096) / 365;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let day = doy - (153 * mp + 2) / 5 + 1;
    let month = if mp < 10 { mp + 3 } else { mp - 9 };
    let year = yoe + era * 400 + i64::from(month <= 2);
    (year, month, day)
}

/// Day count of `year`-`month0`-`day` where `month0` may be outside 0..12 (it carries
/// into the year, as `Date.setMonth` does).
pub(crate) fn days_from_ymd0(year: i64, month0: i64, day: i64) -> i64 {
    days_from_civil(year + month0.div_euclid(12), month0.rem_euclid(12) + 1, day)
}

/// Calendar fields of a local time (UTC instant plus zone offset).
#[derive(Debug, Clone, Copy, PartialEq)]
pub(crate) struct Fields {
    pub year: i64,
    /// 1..=12
    pub month: i64,
    /// 1..=31
    pub day: i64,
    /// 0..=23
    pub hour: i64,
    pub minute: i64,
    pub second: i64,
    pub milli: i64,
    /// 0 is Sunday.
    pub weekday: i64,
    /// The instant has a sub-millisecond part.
    pub frac: bool,
}

impl Fields {
    /// Fields of `local_ms` (floor division, so instants before the epoch are right).
    pub fn of(local_ms: f64) -> Self {
        let whole = local_ms.floor();
        let ms = whole as i64;
        let days = ms.div_euclid(DAY_MS);
        let rem = ms.rem_euclid(DAY_MS);
        let (year, month, day) = civil_from_days(days);
        Self {
            year,
            month,
            day,
            hour: rem / 3_600_000,
            minute: rem / 60_000 % 60,
            second: rem / 1000 % 60,
            milli: rem % 1000,
            weekday: (days + 4).rem_euclid(7),
            frac: local_ms != whole,
        }
    }
}

/// Local fields of the UTC instant `utc_ms` in `zone`.
pub(crate) fn local_fields<Z: TimeZone>(zone: &Z, utc_ms: f64) -> Fields {
    Fields::of(utc_ms + zone.offset_ms(utc_ms))
}

/// The UTC instant whose local time is `local_ms`.
///
/// The offset is taken at the candidate instant. On a daylight-saving gap (a local
/// time that does not exist) the result is moved forward past the gap, as
/// `new Date(y, m, d, ...)` does; on an overlap (a local time that happens twice) the
/// earlier instant is used.
pub(crate) fn local_to_utc<Z: TimeZone>(zone: &Z, local_ms: f64) -> f64 {
    let day = DAY_MS as f64;
    let before = zone.offset_ms(local_ms - day);
    let after = zone.offset_ms(local_ms + day);
    let (a, b) = (local_ms - before, local_ms - after);
    let a_ok = zone.offset_ms(a) == before;
    let b_ok = zone.offset_ms(b) == after;
    match (a_ok, b_ok) {
        (true, true) => a.min(b),
        (true, false) => a,
        (false, true) => b,
        // In a gap: the offset from before the jump lands after it.
        (false, false) => a,
    }
}

/// The UTC instant of local midnight on the day count `days`.
pub(crate) fn local_midnight<Z: TimeZone>(zone: &Z, days: i64) -> f64 {
    local_to_utc(zone, (days * DAY_MS) as f64)
}

#[cfg(test)]
mod tests {
    use super::*;

    const HOUR: f64 = 3_600_000.0;

    #[test]
    fn civil_round_trip() {
        for d in (-800_000..800_000).step_by(37) {
            let (y, m, dd) = civil_from_days(d);
            assert_eq!(days_from_civil(y, m, dd), d);
        }
        assert_eq!(days_from_civil(1970, 1, 1), 0);
        assert_eq!(civil_from_days(-1), (1969, 12, 31));
        assert_eq!(days_from_civil(2026, 3, 8), 20_520);
    }

    #[test]
    fn fields_before_epoch() {
        let days = days_from_civil(-44, 3, 15);
        let f = Fields::of((days * DAY_MS) as f64 - 1.0);
        assert_eq!((f.year, f.month, f.day), (-44, 3, 14));
        assert_eq!((f.hour, f.minute, f.second, f.milli), (23, 59, 59, 999));
        let f = Fields::of(-1.0);
        assert_eq!((f.year, f.month, f.day, f.weekday), (1969, 12, 31, 3));
    }

    /// New York 2026 by hand: EDT from 2026-03-08T07:00Z to 2026-11-01T06:00Z, else EST.
    struct Ny;

    fn utc(y: i64, m: i64, d: i64) -> f64 {
        (days_from_civil(y, m, d) * DAY_MS) as f64
    }

    impl TimeZone for Ny {
        fn offset_ms(&self, t: f64) -> f64 {
            if t >= utc(2026, 3, 8) + 7.0 * HOUR && t < utc(2026, 11, 1) + 6.0 * HOUR {
                -4.0 * HOUR
            } else {
                -5.0 * HOUR
            }
        }
    }

    #[test]
    fn gap_moves_forward_and_overlap_takes_earlier() {
        // 02:30 local on 2026-03-08 does not exist: it becomes 03:30 EDT = 07:30Z.
        let t = local_to_utc(&Ny, utc(2026, 3, 8) + 2.5 * HOUR);
        assert_eq!(t, utc(2026, 3, 8) + 7.5 * HOUR);
        // 01:30 local on 2026-11-01 happens twice: the earlier is EDT = 05:30Z.
        let t = local_to_utc(&Ny, utc(2026, 11, 1) + 1.5 * HOUR);
        assert_eq!(t, utc(2026, 11, 1) + 5.5 * HOUR);
        // An ordinary time.
        let t = local_to_utc(&Ny, utc(2026, 1, 5) + 9.0 * HOUR);
        assert_eq!(t, utc(2026, 1, 5) + 14.0 * HOUR);
    }
}
