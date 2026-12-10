//! Fixture for tests/e2e/run.sh: reports how it was started. Built with the
//! hand-back helper as the template has it.
#[path = "../../../../templates/rust/js_fallback.rs"]
mod js_fallback;
// The updates template (docs/updates.md) is compiled here too, for its tests.
#[cfg(test)]
#[allow(dead_code)]
#[path = "../../../../templates/updates/update_check.rs"]
mod update_check;

include!("toy.rs");
