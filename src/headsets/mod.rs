//! The headsets EarShotMixer knows beyond their audio. One file per headset, one line here.
//! How to write one: `docs/headsets.md`.

use crate::headset::Model;

mod arctis_nova_pro_wireless;
mod logitech_g535;

pub static ALL: [&Model; 2] = [&arctis_nova_pro_wireless::MODEL, &logitech_g535::MODEL];
