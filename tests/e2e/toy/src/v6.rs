//! Fixture: the toy with the hand-back helper as ported projects carry it
//! today, v6, kept as it was in js_fallback_v6.rs (templates/rust/js_fallback.rs
//! at rustify 5541298). That helper finds its package by the binary's place
//! inside the package or by the root variable, and knows nothing of the
//! commands directory of launcher v5. A project that has not updated its
//! helper must keep working as it is: the pipeline's own tests run this
//! binary through the launcher on every system and under every package
//! manager. Do not bring the file up to date.
#[path = "js_fallback_v6.rs"]
mod js_fallback;

include!("toy.rs");
