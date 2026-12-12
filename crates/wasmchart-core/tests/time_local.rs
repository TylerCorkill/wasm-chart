//! `NativeLocal` (the machine's zone through `chrono::Local`) against the New York d3
//! fixtures. An independent check from `time.rs`, which builds its New York zone from
//! `chrono-tz`.
//!
//! Only meaningful with `TZ=America/New_York`, which CI sets in a dedicated step:
//!
//!   TZ=America/New_York cargo test -p wasmchart-core --test time_local
//!
//! Under any other `TZ` the test prints a skip notice and passes, so plain
//! `cargo test` stays green (no `std::env::set_var`).

#[path = "common/time_cases.rs"]
mod cases;

#[cfg(not(target_arch = "wasm32"))]
#[test]
fn native_local_matches_new_york_fixtures() {
    if std::env::var("TZ").as_deref() != Ok("America/New_York") {
        eprintln!("skipped: TZ is not America/New_York (CI runs this test with it set)");
        return;
    }
    cases::check_all(
        &cases::load("time-new-york.json"),
        &wasmchart_core::scale::NativeLocal,
    );
}
