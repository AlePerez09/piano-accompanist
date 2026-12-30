//! Real-time score following and accompaniment.
//!
//! [`follower`] works out where the player is, [`accompanist`] decides when each
//! accompaniment note should sound, and [`simulator`] plays imperfect
//! performances with known answers so both can be measured.

pub mod accompanist;
pub mod evaluate;
pub mod follower;
pub mod midi;
pub mod score;
pub mod simulator;
pub mod synth;
