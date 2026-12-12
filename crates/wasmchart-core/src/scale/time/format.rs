//! Tick labels: d3's multi-scale time format, English, 12-hour clock, fixed in Rust
//! (no `Intl`, P2).
//!
//! Each tick takes the first format of this list whose boundary it is not on:
//!
//! | not on a boundary of | format | example |
//! |---|---|---|
//! | second | `.%L` | `.250` |
//! | minute | `:%S` | `:45` |
//! | hour | `%I:%M` | `12:30` |
//! | day | `%I %p` | `12 PM` |
//! | week (not a Sunday) | `%a %d` | `Thu 12` |
//! | month | `%b %d` | `Mar 12` |
//! | year | `%B` | `March` |
//! | (a Jan 1 midnight) | `%Y` | `2026` |
//!
//! All checks use the zone's local fields.

use super::zone::{TimeZone, local_fields};

const MONTHS: [&str; 12] = [
    "January",
    "February",
    "March",
    "April",
    "May",
    "June",
    "July",
    "August",
    "September",
    "October",
    "November",
    "December",
];
const DAYS: [&str; 7] = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];

/// The label of the UTC instant `utc_ms` in `zone`.
pub(crate) fn format_tick<Z: TimeZone>(zone: &Z, utc_ms: f64) -> String {
    format_at(zone, utc_ms, tick_level(zone, utc_ms))
}

/// How fine a label `utc_ms` needs: 0 milliseconds, 1 seconds, 2 minutes, 3 hours, 4 days,
/// 5 months, 6 years; the first boundary the instant is not on.
pub(crate) fn tick_level<Z: TimeZone>(zone: &Z, utc_ms: f64) -> u8 {
    let f = local_fields(zone, utc_ms);
    if f.frac || f.milli != 0 {
        0
    } else if f.second != 0 {
        1
    } else if f.minute != 0 {
        2
    } else if f.hour != 0 {
        3
    } else if f.day != 1 {
        4
    } else if f.month != 1 {
        5
    } else {
        6
    }
}

/// The label of `utc_ms` in the format of `level` (see [`tick_level`]).
pub(crate) fn format_at<Z: TimeZone>(zone: &Z, utc_ms: f64, level: u8) -> String {
    let f = local_fields(zone, utc_ms);
    let month_name = MONTHS[(f.month - 1) as usize];
    match level {
        0 => format!(".{:03}", f.milli),
        1 => format!(":{:02}", f.second),
        2 => format!("{:02}:{:02}", hour12(f.hour), f.minute),
        3 => format!("{:02} {}", hour12(f.hour), meridiem(f.hour)),
        4 if f.weekday != 0 => format!("{} {:02}", DAYS[f.weekday as usize], f.day),
        4 => format!("{} {:02}", &month_name[..3], f.day),
        5 => month_name.to_string(),
        _ => year(f.year),
    }
}

fn hour12(hour: i64) -> i64 {
    if hour % 12 == 0 { 12 } else { hour % 12 }
}

fn meridiem(hour: i64) -> &'static str {
    if hour < 12 { "AM" } else { "PM" }
}

/// `%Y`: four digits for 0..=9999, otherwise the plain signed integer.
fn year(y: i64) -> String {
    if (0..=9999).contains(&y) {
        format!("{y:04}")
    } else {
        y.to_string()
    }
}

#[cfg(test)]
mod tests {
    use super::super::zone::{Utc, days_from_civil};
    use super::*;

    fn at(y: i64, mo: i64, d: i64, h: i64, mi: i64, s: i64, ms: i64) -> f64 {
        (days_from_civil(y, mo, d) * 86_400_000 + h * 3_600_000 + mi * 60_000 + s * 1000 + ms)
            as f64
    }

    #[test]
    fn picks_the_first_unmet_boundary() {
        let l = |t| format_tick(&Utc, t);
        assert_eq!(l(at(2026, 3, 12, 12, 30, 45, 250)), ".250");
        assert_eq!(l(at(2026, 3, 12, 12, 30, 45, 0)), ":45");
        assert_eq!(l(at(2026, 3, 12, 12, 30, 0, 0)), "12:30");
        assert_eq!(l(at(2026, 3, 12, 15, 0, 0, 0)), "03 PM");
        assert_eq!(l(at(2026, 3, 12, 12, 0, 0, 0)), "12 PM");
        assert_eq!(l(at(2026, 3, 12, 0, 0, 0, 0)), "Thu 12");
        // A Sunday falls through to the month-day format.
        assert_eq!(l(at(2026, 3, 8, 0, 0, 0, 0)), "Mar 08");
        assert_eq!(l(at(2026, 3, 1, 0, 0, 0, 0)), "March");
        assert_eq!(l(at(2026, 1, 1, 0, 0, 0, 0)), "2026");
        assert_eq!(l(at(2026, 1, 1, 0, 0, 0, 0) + 0.5), ".000");
    }

    #[test]
    fn years_outside_four_digits() {
        let l = |t| format_tick(&Utc, t);
        assert_eq!(l(at(-44, 1, 1, 0, 0, 0, 0)), "-44");
        assert_eq!(l(at(12345, 1, 1, 0, 0, 0, 0)), "12345");
        assert_eq!(l(at(99, 1, 1, 0, 0, 0, 0)), "0099");
        assert_eq!(l(at(0, 1, 1, 0, 0, 0, 0)), "0000");
    }

    #[test]
    fn midnight_and_noon() {
        let l = |t| format_tick(&Utc, t);
        assert_eq!(l(at(2026, 3, 12, 0, 30, 0, 0)), "12:30");
        assert_eq!(l(at(2026, 3, 12, 1, 0, 0, 0)), "01 AM");
    }
}
