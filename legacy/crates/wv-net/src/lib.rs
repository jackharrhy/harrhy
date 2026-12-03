//! `wv-net`: WASM-safe binary `NetWire` protocol, GoldSrc client prediction/reconciliation,
//! snapshot interpolation buffer, motion smoothness probe, stats, and pluggable transports.

pub mod client;
pub mod interpolation;
pub mod listen;
pub mod prediction;
pub mod probe;
pub mod protocol;
pub mod server_sim;
pub mod stats;
pub mod transport;
pub mod wire;
