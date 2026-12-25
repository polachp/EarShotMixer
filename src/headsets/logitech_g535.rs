//! Logitech G535. The USB receiver stays plugged in and keeps its audio devices listed while the
//! headset is off, so `Online` is what tells the engine to move to the next output.
//!
//! Requests, replies and events captured from a real headset with `examples/g535_probe.rs`
//! (2026-12-25, G HUB running). The battery request and the voltage curve are from HeadsetControl 3.1.0.

use crate::headset::{Decode, Field, Model, Report};
use std::time::Duration;

/// Millivolts and percent, falling, as measured on a new headset for HeadsetControl. G HUB agreed at
/// the one point compared: 3963 mV is 78 %.
static CURVE: [(u16, u8); 43] = [
    (4175, 100), (4135, 98), (4124, 97), (4109, 96), (4106, 95), (4066, 90), (4055, 87), (4047, 86), (4036, 85), (4025, 84), (4000, 83),
    (3985, 81), (3974, 80), (3971, 79), (3963, 78), (3945, 72), (3934, 71), (3916, 67), (3894, 64), (3887, 63), (3872, 61), (3839, 56),
    (3817, 50), (3806, 48), (3788, 39), (3774, 34), (3766, 30), (3752, 26), (3741, 22), (3730, 20), (3719, 17), (3701, 13), (3688, 10),
    (3679, 8), (3675, 6), (3664, 5), (3640, 4), (3600, 3), (3540, 2), (3485, 1), (3445, 1), (3405, 1), (3339, 0),
];

/// Two bytes of voltage, then flags: bit 0 the headset is there and the voltage is real, bit 1 charging.
/// Bits 2 and 4 come and go in the events, so the byte is never compared as a whole.
static FIELDS: [(Field, usize, Decode); 3] = [(Field::Online, 6, Decode::Bit(0)), (Field::Charging, 6, Decode::Bit(1)), (Field::Battery, 4, Decode::Millivolts(&CURVE))];

pub static MODEL: Model = Model {
    name: "Logitech G535",
    vendor: 0x046D,
    products: &[0x0AC4],
    interface: "mi_03&col02",
    event_interfaces: &[],
    output_name: "Logitech G535",
    report_length: 20,
    status_request: &[0x11, 0xFF, 0x05, 0x0D],
    reports: &[
        Report { prefix: &[0x11, 0xFF, 0x05, 0x0D], fields: &FIELDS },
        // What the receiver says by itself when the headset is switched on or off, or the charger goes in.
        // Taking the charger out says nothing: the next poll shows it.
        Report { prefix: &[0x11, 0xFF, 0x05, 0x00], fields: &FIELDS },
        // The request refused because the headset is off. Always false: the prefix holds the very byte.
        Report { prefix: &[0x11, 0xFF, 0xFF, 0x05, 0x0D, 0x02], fields: &[(Field::Online, 5, Decode::IsNot(0x02)), (Field::Charging, 5, Decode::IsNot(0x02))] },
    ],
    dial_on: &[],
    dial_off: &[],
    settings: &[],
    oled: None,
    pace: Duration::ZERO,
    // shortcut: a guess. 27 s after unplugging the voltage was still 37 mV (some 5 %) above where it was
    // before charging, and falling slowly. Set it from a longer capture.
    charge_settle: Duration::from_secs(60),
};

#[cfg(test)]
mod tests {
    use super::MODEL;
    use crate::engine::{DeviceInfo, Presence};
    use crate::headset::{decode, Headset, HidLink, HidTransport, Model, State};
    use std::sync::mpsc;
    use std::time::Duration;

    /// The first bytes of a captured message; the rest of the 20 were zeros.
    fn message(start: &[u8]) -> Vec<u8> {
        let mut all = start.to_vec();
        all.resize(20, 0);
        all
    }

    fn read(state: &mut State, start: &[u8]) -> (Option<bool>, Option<bool>, Option<u32>) {
        assert!(decode(&MODEL, &message(start), state), "{start:02x?}");
        (state.online, state.charging, state.battery.map(|b| (b * 100.0).round() as u32))
    }

    #[test]
    fn reads_what_a_real_receiver_said() {
        let mut s = State::default();
        assert_eq!(read(&mut s, &[0x11, 0xFF, 0x05, 0x0D, 0x0F, 0x7B, 0x01]), (Some(true), Some(false), Some(78)), "what G HUB showed");
        assert_eq!(read(&mut s, &[0x11, 0xFF, 0x05, 0x00, 0x00, 0x00, 0x00]), (Some(false), Some(false), Some(78)), "switched off: 0 mV is not a reading");
        assert_eq!(read(&mut s, &[0x11, 0xFF, 0x05, 0x00, 0x0F, 0x70, 0x11]), (Some(true), Some(false), Some(74)), "switched on");
        assert_eq!(read(&mut s, &[0x11, 0xFF, 0xFF, 0x05, 0x0D, 0x02]), (Some(false), Some(false), Some(74)), "asked while off");
        assert_eq!(read(&mut s, &[0x11, 0xFF, 0x05, 0x00, 0x0F, 0x74, 0x07]), (Some(true), Some(true), Some(76)), "charger in");
        assert_eq!(read(&mut s, &[0x11, 0xFF, 0x05, 0x0D, 0x10, 0x61, 0x03]), (Some(true), Some(true), Some(100)), "the charger's voltage, not the battery's");
        // Other replies seen while G HUB talks to it.
        for other in [&[0x11u8, 0xFF, 0x05, 0x1B, 0x0F][..], &[0x11, 0xFF, 0xFF, 0x05, 0x0B, 0x02], &[0x11, 0xFF, 0x04, 0x0B]] {
            assert!(!decode(&MODEL, &message(other), &mut s), "{other:02x?}");
        }
    }

    #[test]
    fn the_curve_covers_every_voltage() {
        let percent = |mv: u16| read(&mut State::default(), &[0x11, 0xFF, 0x05, 0x0D, (mv >> 8) as u8, mv as u8, 0x01]).2.unwrap();
        assert_eq!([5000, 4175, 3730, 3664, 3339, 1].map(percent), [100, 100, 20, 5, 0, 0]);
        let all: Vec<u32> = (3200..4300).map(percent).collect();
        assert!(all.windows(2).all(|w| w[0] <= w[1] && w[1] - w[0] <= 1), "it never jumps or turns back");
    }

    /// Plays messages the test sends, as if the receiver had said them.
    struct Replay(mpsc::Receiver<Vec<u8>>);
    impl HidLink for Replay {
        fn write(&mut self, message: &[u8]) -> Result<(), String> {
            assert_eq!((message.len(), &message[..4]), (20, MODEL.status_request), "only ever asks for the battery");
            Ok(())
        }
        fn feature(&mut self, _: &[u8]) -> Result<(), String> {
            Err("nothing to draw on".into())
        }
        fn read(&mut self, into: &mut [u8], timeout: Duration) -> Result<usize, String> {
            let Ok(next) = self.0.recv_timeout(timeout) else { return Ok(0) };
            into[..next.len()].copy_from_slice(&next);
            Ok(next.len())
        }
    }
    struct Plugged(Option<Replay>);
    impl HidTransport for Plugged {
        type Link = Replay;
        fn open(&mut self, models: &'static [&'static Model]) -> Option<(&'static Model, Replay)> {
            self.0.take().map(|link| (*models.iter().find(|m| m.name == MODEL.name).unwrap(), link))
        }
    }

    #[test]
    fn switching_it_off_takes_its_output_away_and_back() {
        let (say, heard) = mpsc::channel();
        let (changed, changes) = mpsc::channel();
        let headset = Headset::start(Plugged(Some(Replay(heard))), &crate::headsets::ALL, move |s| changed.send(s.clone()).unwrap());
        let output = |name: &str| DeviceInfo { id: name.into(), name: name.into(), channels: 2, sample_rate: 48000, spatial: false };
        let (g535, speakers) = (output("Headset Earphone (Logitech G535 Gaming Headset)"), output("Speakers (Realtek(R) Audio)"));
        let after = |start: &[u8]| {
            say.send(message(start)).unwrap();
            changes.recv_timeout(Duration::from_secs(5)).expect("a change")
        };
        assert!(after(&[0x11, 0xFF, 0x05, 0x0D, 0x0F, 0x7B, 0x01]).battery.is_some());
        assert!(headset.is_on(&g535));
        after(&[0x11, 0xFF, 0x05, 0x00, 0x00, 0x00, 0x00]);
        assert!(!headset.is_on(&g535) && headset.is_on(&speakers));
        after(&[0x11, 0xFF, 0x05, 0x00, 0x0F, 0x70, 0x11]);
        assert!(headset.is_on(&g535));
        // On the charger there is no percent to show, nor right after it: the voltage is not the battery's yet.
        let charging = after(&[0x11, 0xFF, 0x05, 0x00, 0x0F, 0x74, 0x07]);
        assert_eq!((charging.charging, charging.battery), (Some(true), None));
        say.send(message(&[0x11, 0xFF, 0x05, 0x0D, 0x10, 0x61, 0x01])).unwrap();
        assert!(changes.recv_timeout(Duration::from_millis(300)).is_err(), "just unplugged still reads as charging");
        headset.stop();
    }
}
