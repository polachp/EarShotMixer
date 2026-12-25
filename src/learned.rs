//! Headsets nobody wrote a table for: a guided check watches what changes while the user switches
//! the headset off and on and its charger in and out. What the receiver says by itself, the same way
//! both times, becomes a `Rule`: on and off, charging and the battery level each on its own, because a
//! headset may tell only some of them. The engine follows on and off (`Learned` is its `Presence`).
//!
//! Everything here only listens. `Receiver` has no way to send anything, on purpose: a command we
//! don't know could change a headset's settings.

use crate::engine::{DeviceInfo, Presence};
use crate::native;
use cpal::traits::{DeviceTrait, HostTrait, StreamTrait};
use std::sync::atomic::{AtomicBool, AtomicU32, Ordering::Relaxed};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

/// Messages from a USB device, and which of its collections each came from.
pub trait Receiver {
    /// Waits up to `timeout`. `Ok(None)`: nothing came. `Err`: the device is gone.
    fn read(&mut self, timeout: Duration) -> Result<Option<(String, Vec<u8>)>, String>;
}

pub trait Receivers: Send + 'static {
    type Link: Receiver;
    /// Every collection `wanted` says yes to. `None`: there is none, or none opens.
    fn open(&mut self, wanted: &dyn Fn(&str) -> bool) -> Option<Self::Link>;
}

#[derive(Default)]
pub struct Usb;

pub struct UsbReceiver(Vec<(Collection, hidapi::HidDevice)>);

impl UsbReceiver {
    /// The battery levels its collections declare. Windows has read the descriptors already: nothing is sent.
    fn levels(&self) -> Vec<Level> {
        let read = |(c, device): &(Collection, hidapi::HidDevice)| {
            let mut descriptor = [0u8; hidapi::MAX_REPORT_DESCRIPTOR_SIZE];
            let n = device.get_report_descriptor(&mut descriptor).unwrap_or(0);
            battery_fields(&c.from, &descriptor[..n])
        };
        self.0.iter().flat_map(read).collect()
    }
}

/// One of the parts Windows splits a USB device into, and what it says it is for.
#[derive(Debug, Clone, PartialEq, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Collection {
    pub from: String,
    pub usage_page: u16,
    pub usage: u16,
}

/// "\\?\hid#vid_046d&pid_0ac4&mi_03&col02#8&1a2b..." -> "vid_046d&pid_0ac4&mi_03&col02": the same on every USB port and every PC.
fn collection(path: &str) -> Option<String> {
    let part = path.split('#').nth(1)?.to_ascii_lowercase();
    part.starts_with("vid_").then_some(part) // Bluetooth paths look different and carry the device's address
}

/// Keyboards and mice: a receiver shared with one must not have its keys end up in a report.
const GENERIC_DESKTOP: u16 = 0x01;

impl Receivers for Usb {
    type Link = UsbReceiver;
    fn open(&mut self, wanted: &dyn Fn(&str) -> bool) -> Option<UsbReceiver> {
        let api = hidapi::HidApi::new().ok()?;
        let open: Vec<_> = api
            .device_list()
            .filter(|d| d.usage_page() != GENERIC_DESKTOP)
            .filter_map(|d| {
                let from = collection(&d.path().to_string_lossy()).filter(|c| wanted(c))?;
                Some((Collection { from, usage_page: d.usage_page(), usage: d.usage() }, d.open_device(&api).ok()?))
            })
            .collect();
        (!open.is_empty()).then_some(UsbReceiver(open))
    }
}

impl Receiver for UsbReceiver {
    fn read(&mut self, timeout: Duration) -> Result<Option<(String, Vec<u8>)>, String> {
        let each = (timeout.as_millis() as i32 / self.0.len().max(1) as i32).max(1);
        let mut buffer = [0u8; 1024];
        let mut i = 0;
        while i < self.0.len() {
            match self.0[i].1.read_timeout(&mut buffer, each) {
                Ok(0) => i += 1,
                Ok(n) => {
                    // The next read starts with the others, so one that never stops talking can't drown them.
                    let from = self.0[i].0.from.clone();
                    self.0.rotate_left(i + 1);
                    return Ok(Some((from, buffer[..n].to_vec())));
                }
                Err(e) if self.0.len() == 1 => return Err(e.to_string()),
                Err(_) => drop(self.0.remove(i)), // Windows keeps some collections to itself
            }
        }
        Ok(None)
    }
}

/// A message, or how one starts.
#[derive(Debug, Clone, PartialEq, serde::Serialize, serde::Deserialize)]
pub struct Sign {
    /// `collection` of the device path.
    pub from: String,
    pub bytes: Vec<u8>,
}

/// How a headset says that it was switched off and on.
#[derive(Debug, Clone, PartialEq, serde::Serialize, serde::Deserialize)]
pub struct Power {
    /// Exactly this message: it is off.
    pub off: Sign,
    /// Anything else that starts like this: it is on. The rest may change, it often holds a battery level.
    pub on: Sign,
}

impl Power {
    fn read(&self, from: &str, bytes: &[u8]) -> Option<bool> {
        if from == self.off.from && bytes == self.off.bytes {
            return Some(false);
        }
        (from == self.on.from && bytes.starts_with(&self.on.bytes)).then_some(true)
    }
}

/// How a headset says that it is charging: in messages that start like `kind`, the byte at `at` is `value`. Any other value: it isn't.
#[derive(Debug, Clone, PartialEq, serde::Serialize, serde::Deserialize)]
pub struct Charging {
    pub kind: Sign,
    pub at: usize,
    pub value: u8,
}

impl Charging {
    fn read(&self, from: &str, bytes: &[u8]) -> Option<bool> {
        (from == self.kind.from && bytes.starts_with(&self.kind.bytes)).then(|| bytes.get(self.at).map(|b| *b == self.value))?
    }
}

/// A byte the device's own HID descriptor declares as its battery level, from `min` to `max`.
#[derive(Debug, Clone, PartialEq, serde::Serialize, serde::Deserialize)]
pub struct Level {
    /// Messages that start with this (the report id, or nothing when the device doesn't use them).
    pub kind: Sign,
    pub at: usize,
    pub min: u8,
    pub max: u8,
}

impl Level {
    /// 0 to 1.
    fn read(&self, from: &str, bytes: &[u8]) -> Option<f32> {
        let byte = *bytes.get(self.at).filter(|_| from == self.kind.from && bytes.starts_with(&self.kind.bytes))?;
        (self.min..=self.max).contains(&byte).then(|| (byte - self.min) as f32 / (self.max - self.min) as f32)
    }
}

/// What a check learned about one headset. Each part stands on its own; a missing one is never shown or acted on.
#[derive(Debug, Clone, PartialEq, serde::Serialize, serde::Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Rule {
    /// Part of the name of the headset's output, as in `Model::output_name`.
    pub output_name: String,
    pub power: Option<Power>,
    pub charging: Option<Charging>,
    pub battery: Option<Level>,
}

impl Rule {
    fn wants(&self, from: &str) -> bool {
        let power = self.power.iter().flat_map(|p| [&p.off, &p.on]);
        power.chain(self.charging.iter().map(|c| &c.kind)).chain(self.battery.iter().map(|b| &b.kind)).any(|sign| sign.from == from)
    }

    /// Takes a message into what is known.
    fn hear(&self, from: &str, bytes: &[u8], known: &mut Heard) {
        if let Some(on) = self.power.as_ref().and_then(|p| p.read(from, bytes)) {
            known.online = Some(on);
        }
        if known.online == Some(false) {
            (known.charging, known.battery) = (None, None); // from before it went off
            return;
        }
        known.charging = self.charging.as_ref().and_then(|c| c.read(from, bytes)).or(known.charging);
        known.battery = self.battery.as_ref().and_then(|b| b.read(from, bytes)).or(known.battery);
    }
}

/// HID usages for a battery's charge: Battery Strength, and the two states of charge of the Battery System page.
const BATTERY_USAGES: [u32; 3] = [0x0006_0020, 0x0085_0064, 0x0085_0065];

/// Finds the battery levels in a HID report descriptor: input fields of one whole byte with one of those usages.
fn battery_fields(from: &str, descriptor: &[u8]) -> Vec<Level> {
    #[derive(Clone, Copy, Default)]
    struct Global {
        page: u32,
        min: i64,
        max: i64,
        size: usize,
        count: usize,
        id: u8,
    }
    let (mut now, mut stack, mut usages, mut found) = (Global::default(), Vec::new(), Vec::new(), Vec::new());
    let mut filled = std::collections::HashMap::<u8, usize>::new(); // bits so far, per report id
    let mut rest = descriptor;
    while let [prefix, tail @ ..] = rest {
        if *prefix == 0xFE {
            break; // a long item: nobody uses them, and what follows can't be trusted
        }
        let Some(data) = tail.get(..[0, 1, 2, 4][(prefix & 3) as usize]) else { break };
        rest = &tail[data.len()..];
        let value = data.iter().rev().fold(0u32, |v, b| v << 8 | *b as u32);
        let signed = match data { [b] => *b as i8 as i64, [a, b] => i16::from_le_bytes([*a, *b]) as i64, _ => value as i32 as i64 };
        match prefix & 0xFC {
            0x04 => now.page = value,
            0x14 => now.min = signed,
            0x24 => now.max = if signed < now.min { value as i64 } else { signed }, // many write 255 in one byte
            0x74 => now.size = value as usize,
            0x84 => now.id = value as u8,
            0x94 => now.count = value as usize,
            0xA4 => stack.push(now),
            0xB4 => now = stack.pop().unwrap_or_default(),
            0x08 => usages.push(if data.len() == 4 { value } else { now.page << 16 | value }),
            0x80 => {
                let start = filled.entry(now.id).or_default();
                let variable = value & 3 == 2; // data, one field per usage
                for (i, usage) in usages.iter().enumerate().take(now.count) {
                    let bit = *start + i * now.size;
                    if variable && BATTERY_USAGES.contains(usage) && now.size == 8 && bit % 8 == 0 && now.min >= 0 && now.max > now.min && now.max <= 255 {
                        let id = (now.id != 0).then_some(now.id);
                        found.push(Level { kind: Sign { from: from.into(), bytes: id.into_iter().collect() }, at: bit / 8 + id.is_some() as usize, min: now.min as u8, max: now.max as u8 });
                    }
                }
                *start = start.saturating_add(now.size.saturating_mul(now.count));
                usages.clear();
            }
            0x90 | 0xB0 | 0xA0 | 0xC0 => usages.clear(), // output, feature, collection, end: locals end with them
            _ => {}
        }
    }
    found
}

#[derive(Debug, Clone, PartialEq, serde::Serialize)]
#[serde(tag = "kind", rename_all = "camelCase")]
pub enum What {
    /// `times`: the same one, over and over.
    Message { from: String, bytes: Vec<u8>, times: u32 },
    /// Windows lists the headset's output, or no longer does.
    Listed { listed: bool },
    /// The microphone gives nothing but zeros, or no longer does.
    Mic { silent: bool },
}

#[derive(Debug, Clone, PartialEq, serde::Serialize)]
pub struct Event {
    /// Seconds since its step began.
    pub at: f32,
    #[serde(flatten)]
    pub what: What,
}

/// What the user was asked to do, and what happened meanwhile.
#[derive(Debug, Clone, PartialEq, serde::Serialize)]
pub struct Step {
    /// One of `CHARGER`'s.
    pub id: String,
    /// When they said it was done, in seconds since the step began.
    pub pressed: Option<f32>,
    pub events: Vec<Event>,
    /// The receiver said more than we keep: what is here can't be relied on.
    pub overflow: bool,
}

/// The steps of a check, and whether the headset is on at the end of each.
const POWER: [(&str, bool); 5] = [("normal", true), ("off1", false), ("on1", true), ("off2", false), ("on2", true)];
/// And whether it is charging. The last four may be skipped.
const CHARGER: [(&str, bool); 9] = [("normal", false), ("off1", false), ("on1", false), ("off2", false), ("on2", false), ("in1", true), ("out1", false), ("in2", true), ("out2", false)];
/// A minute of a receiver that talks 60 times a second. More than that isn't one that tells us when something changes.
const MOST_EVENTS: usize = 4000;

#[derive(Debug, Clone, Default, PartialEq, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Recording {
    /// The collections of the headset's receiver that could be listened to.
    pub receiver: Vec<Collection>,
    /// Its microphone could be opened.
    pub mic: bool,
    /// The battery levels the receiver says it can send.
    pub levels: Vec<Level>,
    pub steps: Vec<Step>,
}

impl Recording {
    fn add(&mut self, at: f32, what: What) {
        let Some(step) = self.steps.last_mut() else { return };
        if let What::Message { from, bytes, .. } = &what {
            // Only right after itself: the order is what a rule is learned from.
            if let Some(Event { what: What::Message { from: f, bytes: b, times }, .. }) = step.events.last_mut() {
                if f == from && b == bytes {
                    *times += 1;
                    return;
                }
            }
        }
        if step.events.len() >= MOST_EVENTS {
            step.overflow = true;
        } else {
            step.events.push(Event { at, what });
        }
    }

    /// Whether `state`, fed every event in order, ends each step as `steps` says it was. That is the
    /// whole test: a sign that came only once, or also while nothing happened, fails it. Nothing heard
    /// yet is fine until the first change.
    fn follows(&self, steps: &[(&str, bool)], mut now: Option<bool>, state: impl Fn(&What) -> Option<bool>) -> bool {
        let first = steps[0].1;
        let mut changed = false;
        steps.iter().enumerate().all(|(i, (id, expected))| {
            let Some(step) = self.steps.iter().find(|s| s.id == *id) else { return false };
            changed |= *expected != first;
            for e in &step.events {
                let said = state(&e.what);
                if i == 0 && said == Some(!first) {
                    return false;
                }
                now = said.or(now);
            }
            now == Some(*expected) || (!changed && now.is_none())
        })
    }

    /// Windows stops listing it while it is off: the engine follows that already.
    pub fn windows_follows(&self) -> bool {
        self.follows(&POWER, Some(true), |w| if let What::Listed { listed } = w { Some(*listed) } else { None })
    }

    /// A muted microphone looks the same, so this alone is never used.
    pub fn mic_follows(&self) -> bool {
        self.mic && self.follows(&POWER, Some(true), |w| if let What::Mic { silent } = w { Some(!silent) } else { None })
    }

    /// Messages of a step, each once.
    fn messages(&self, id: &str) -> Vec<(&str, &[u8])> {
        let mut found: Vec<(&str, &[u8])> = Vec::new();
        for e in self.steps.iter().filter(|s| s.id == id).flat_map(|s| &s.events) {
            if let What::Message { from, bytes, .. } = &e.what {
                if !found.contains(&(from.as_str(), bytes.as_slice())) {
                    found.push((from, bytes));
                }
            }
        }
        found
    }

    /// What can be told from the recording. `None`: nothing.
    pub fn learn(&self, output_name: &str) -> Option<Rule> {
        let reliable = !self.steps.iter().any(|s| s.overflow);
        let power = if reliable && !self.windows_follows() { self.learn_power() } else { None };
        let charging = if reliable { self.learn_charging(power.as_ref()) } else { None };
        // The device declares what the byte is, so seeing it once in range is enough. Empty while it plays is a field nobody fills in.
        let sends = |level: &&Level| self.said().any(|(_, from, bytes)| level.read(from, bytes).is_some_and(|v| v > 0.0));
        let battery = self.levels.iter().find(sends).cloned();
        (power.is_some() || charging.is_some() || battery.is_some()).then(|| Rule { output_name: output_name.into(), power, charging, battery })
    }

    /// Every message with the step it came in.
    fn said(&self) -> impl Iterator<Item = (&str, &str, &[u8])> {
        self.steps.iter().flat_map(|s| s.events.iter().filter_map(|e| if let What::Message { from, bytes, .. } = &e.what { Some((s.id.as_str(), from.as_str(), bytes.as_slice())) } else { None }))
    }

    /// The most specific signs that explain every switch.
    fn learn_power(&self) -> Option<Power> {
        let normal = self.messages("normal");
        let both = |a: &str, b: &str| -> Vec<(&str, &[u8])> {
            let second = self.messages(b);
            // shortcut: 64 candidates, a receiver with more new messages than that at every switch needs a person to look
            self.messages(a).into_iter().filter(|m| second.contains(m) && !normal.contains(m)).take(64).collect()
        };
        let sign = |from: &str, bytes: &[u8]| Sign { from: from.into(), bytes: bytes.into() };
        let works = |power: &Power| self.follows(&POWER, None, |w| if let What::Message { from, bytes, .. } = w { power.read(from, bytes) } else { None });
        let (offs, ons) = (both("off1", "off2"), both("on1", "on2"));
        // The usual shape: one kind of message, and what it says after its first bytes differs.
        let alike = offs.iter().flat_map(|(from, m)| (1..m.len()).map(|n| Power { off: sign(from, m), on: sign(from, &m[..n]) }));
        if let Some(power) = alike.filter(works).max_by_key(|p| (p.on.bytes.len(), p.off.bytes.len())) {
            return Some(power);
        }
        // Or two unrelated messages.
        let mut apart = offs.iter().flat_map(|(from, m)| ons.iter().map(|(f, n)| Power { off: sign(from, m), on: sign(f, n) }));
        apart.find(works)
    }

    /// A byte that is one value whenever the charger is in and another whenever it isn't.
    fn learn_charging(&self, power: Option<&Power>) -> Option<Charging> {
        let again = self.messages("in2");
        let mut best: Option<Charging> = None;
        for (from, m) in self.messages("in1").into_iter().take(64) {
            for at in 1..m.len() {
                for n in (1..=at).rev() {
                    let kind = Sign { from: from.into(), bytes: m[..n].into() };
                    let sign = Charging { kind, at, value: m[at] };
                    if best.as_ref().is_some_and(|b| b.kind.bytes.len() >= n) || !again.iter().any(|(f, b)| sign.read(f, b) == Some(true)) {
                        continue;
                    }
                    let follows = || self.follows(&CHARGER, None, |w| if let What::Message { from, bytes, .. } = w { sign.read(from, bytes) } else { None });
                    if self.is_a_state(&sign, power) && follows() {
                        best = Some(sign);
                    }
                }
            }
        }
        best
    }

    /// Whether that byte looks like a state. A charger also raises the voltage and the level, which would
    /// follow it just as well for one check: those have a second byte that moves, or big steps.
    fn is_a_state(&self, sign: &Charging, power: Option<&Power>) -> bool {
        let mut pairs: [Option<(u8, Option<u8>)>; 2] = [None; 2];
        for (_, from, bytes) in self.said() {
            let Some(charging) = sign.read(from, bytes) else { continue };
            if power.and_then(|p| p.read(from, bytes)) == Some(false) {
                continue; // all zeros, as a rule
            }
            let pair = (bytes[sign.at], bytes.get(sign.at + 1).copied());
            if *pairs[charging as usize].get_or_insert(pair) != pair {
                return false;
            }
        }
        pairs[0].is_none_or(|(other, _)| (other < 0x10 && sign.value < 0x10) || (other ^ sign.value).count_ones() == 1)
    }

    /// For the page while a step runs: the microphone, the device list, and the first message (not each
    /// of a hundred) that didn't also come while nothing happened.
    pub fn live(&self) -> Vec<Event> {
        let Some(step) = self.steps.last() else { return Vec::new() };
        let normal = self.messages("normal");
        let new = |w: &What| matches!(w, What::Message { from, bytes, .. } if !normal.contains(&(from, bytes)));
        let message = step.events.iter().find(|e| new(&e.what));
        step.events.iter().filter(|e| !matches!(e.what, What::Message { .. }) || message == Some(*e)).take(6).cloned().collect()
    }
}

/// Everything a check found, for the page and the report.
#[derive(Debug, Clone, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Findings {
    pub recording: Recording,
    pub rule: Option<Rule>,
    pub windows_follows: bool,
    pub mic_follows: bool,
}

struct Watch {
    recording: Mutex<(Recording, Instant)>,
    stop: AtomicBool,
}

/// A running check. Ends when dropped.
pub struct Check {
    watch: Arc<Watch>,
    output_name: String,
}

impl Drop for Check {
    fn drop(&mut self) {
        self.watch.stop.store(true, Relaxed);
    }
}

/// How long the microphone must give only zeros before it counts as silent: a gap in the packets isn't it.
const SILENT_AFTER: Duration = Duration::from_millis(1500);
const LOOK: Duration = Duration::from_millis(250);

impl Check {
    /// `output` and `mic` are device ids, `output_name` what both their names contain.
    pub fn start(output: &str, output_name: &str, mic: Option<&str>) -> Check {
        let watch = Arc::new(Watch { recording: Mutex::new((Recording::default(), Instant::now())), stop: AtomicBool::new(false) });
        let theirs = watch.clone();
        let (output, mic) = (output.to_string(), mic.map(str::to_string));
        std::thread::spawn(move || {
            let peak = Arc::new(AtomicU32::new(0));
            let microphone = mic.and_then(|id| listen_to(&id, peak.clone()).map_err(|e| log::info!("headset check: no microphone level ({e})")).ok());
            let usb = native::usb_ids(&output).map(|(vendor, product)| format!("vid_{vendor:04x}&pid_{product:04x}"));
            let mut receiver = usb.as_ref().and_then(|usb| Usb.open(&|c| c.starts_with(usb.as_str())));
            {
                let mut r = theirs.recording.lock().unwrap();
                r.0.receiver = receiver.iter().flat_map(|r| r.0.iter().map(|(collection, _)| collection.clone())).collect();
                r.0.levels = receiver.iter().flat_map(UsbReceiver::levels).collect();
                r.0.receiver.sort_by(|a, b| a.from.cmp(&b.from));
                r.0.mic = microphone.is_some();
                log::info!("headset check: {} collections, microphone {}", r.0.receiver.len(), if r.0.mic { "open" } else { "not used" });
            }
            let (mut listed, mut silent, mut heard, mut looked) = (true, false, Instant::now(), Instant::now());
            while !theirs.stop.load(Relaxed) {
                let message = match receiver.as_mut().map(|r| r.read(Duration::from_millis(100))) {
                    Some(Ok(message)) => message,
                    Some(Err(_)) => {
                        receiver = None; // unplugged, or the headset took it along: opened again below
                        None
                    }
                    None => {
                        std::thread::sleep(Duration::from_millis(100));
                        None
                    }
                };
                let mut found: Vec<What> = message.map(|(from, bytes)| What::Message { from, bytes, times: 1 }).into_iter().collect();
                if looked.elapsed() >= LOOK {
                    looked = Instant::now();
                    if receiver.is_none() {
                        receiver = usb.as_ref().and_then(|usb| Usb.open(&|c| c.starts_with(usb.as_str())));
                    }
                    let now = native::is_listed(&output);
                    if now != listed {
                        listed = now;
                        found.push(What::Listed { listed });
                    }
                    if microphone.is_some() {
                        if peak.swap(0, Relaxed) != 0 {
                            heard = Instant::now();
                        }
                        let now = heard.elapsed() >= SILENT_AFTER;
                        if now != silent {
                            silent = now;
                            found.push(What::Mic { silent });
                        }
                    }
                }
                let mut r = theirs.recording.lock().unwrap();
                let at = r.1.elapsed().as_secs_f32();
                found.into_iter().for_each(|what| r.0.add(at, what));
            }
        });
        Check { watch, output_name: output_name.into() }
    }

    /// The next step begins. The same one again starts it over, without what it had.
    pub fn step(&self, id: &str) {
        let mut r = self.watch.recording.lock().unwrap();
        r.0.steps.retain(|s| s.id != id);
        r.0.steps.push(Step { id: id.into(), pressed: None, events: Vec::new(), overflow: false });
        r.1 = Instant::now();
    }

    /// The user says they did it.
    pub fn pressed(&self) {
        let mut r = self.watch.recording.lock().unwrap();
        let at = r.1.elapsed().as_secs_f32();
        if let Some(step) = r.0.steps.last_mut() {
            step.pressed = Some(at);
        }
    }

    pub fn live(&self) -> Vec<Event> {
        self.watch.recording.lock().unwrap().0.live()
    }

    pub fn findings(&self) -> Findings {
        let recording = self.watch.recording.lock().unwrap().0.clone();
        Findings { rule: recording.learn(&self.output_name), windows_follows: recording.windows_follows(), mic_follows: recording.mic_follows(), recording }
    }
}

/// Keeps the loudest sample since it was last taken, as bits: all this needs is zero or not. Nothing is stored.
fn listen_to(mic: &str, peak: Arc<AtomicU32>) -> Result<cpal::Stream, String> {
    let e = |e: cpal::Error| e.to_string();
    let device = cpal::default_host().device_by_id(&mic.parse().map_err(e)?).ok_or("it is gone")?;
    let config = device.default_input_config().map_err(e)?;
    let on_samples = move |samples: &[f32], _: &_| {
        let loudest = samples.iter().fold(0f32, |a, s| a.max(s.abs()));
        peak.fetch_max(loudest.to_bits(), Relaxed); // positive floats order like their bits
    };
    let stream = device.build_input_stream(config.config(), on_samples, |_| {}, None).map_err(e)?;
    stream.play().map_err(e)?;
    Ok(stream)
}

/// What a learned headset says now. Each is `None` when it wasn't learned, and until it has said something: it is only listened to, never asked.
#[derive(Debug, Clone, Default, PartialEq, serde::Serialize)]
pub struct Heard {
    pub name: String,
    pub online: Option<bool>,
    pub charging: Option<bool>,
    /// 0 to 1.
    pub battery: Option<f32>,
}

struct Watcher {
    rule: Rule,
    heard: Arc<Mutex<Heard>>,
    stop: Arc<AtomicBool>,
}

impl Drop for Watcher {
    fn drop(&mut self) {
        self.stop.store(true, Relaxed);
    }
}

/// Follows the headsets a check learned to read. No thread runs while there are none.
#[derive(Clone)]
pub struct Learned {
    watchers: Arc<Mutex<Vec<Watcher>>>,
    on_change: Arc<dyn Fn() + Send + Sync>,
}

const RETRY: Duration = Duration::from_secs(2);

impl Learned {
    /// `on_change` runs on a watcher's thread whenever a headset said something new.
    pub fn new(on_change: impl Fn() + Send + Sync + 'static) -> Learned {
        Learned { watchers: Arc::default(), on_change: Arc::new(on_change) }
    }

    /// The rules to follow from now on. One that stays keeps what it knows. A headset with a table of its own needs none.
    pub fn set_rules<R: Receivers>(&self, rules: Vec<Rule>, open: impl Fn() -> R) {
        let mut watchers = self.watchers.lock().unwrap();
        watchers.retain(|w| rules.contains(&w.rule));
        for rule in rules {
            if watchers.iter().any(|w| w.rule == rule) || crate::headsets::ALL.iter().any(|m| rule.output_name.contains(m.output_name)) {
                continue;
            }
            let watcher = Watcher { rule: rule.clone(), heard: Arc::new(Mutex::new(Heard { name: rule.output_name.clone(), ..Heard::default() })), stop: Arc::default() };
            let (heard, stop, on_change, mut receivers) = (watcher.heard.clone(), watcher.stop.clone(), self.on_change.clone(), open());
            std::thread::spawn(move || {
                let say = |next: Heard| {
                    let was = std::mem::replace(&mut *heard.lock().unwrap(), next.clone());
                    if was != next && !stop.load(Relaxed) {
                        if was.online != next.online {
                            log::info!("{}: {}", next.name, match next.online { Some(true) => "switched on", Some(false) => "switched off", None => "receiver went away" });
                        }
                        on_change();
                    }
                };
                while !stop.load(Relaxed) {
                    if let Some(mut link) = receivers.open(&|c| rule.wants(c)) {
                        while !stop.load(Relaxed) {
                            match link.read(Duration::from_millis(500)) {
                                Ok(Some((from, bytes))) => {
                                    let mut next = heard.lock().unwrap().clone();
                                    rule.hear(&from, &bytes, &mut next);
                                    say(next);
                                }
                                Ok(None) => {}
                                Err(_) => break,
                            }
                        }
                        say(Heard { name: rule.output_name.clone(), ..Heard::default() }); // whatever it was, it may be something else when the receiver is back
                    }
                    std::thread::sleep(RETRY);
                }
            });
            watchers.push(watcher);
        }
    }

    pub fn heard(&self) -> Vec<Heard> {
        self.watchers.lock().unwrap().iter().map(|w| w.heard.lock().unwrap().clone()).collect()
    }
}

impl Presence for Learned {
    fn is_on(&self, output: &DeviceInfo) -> bool {
        !self.heard().iter().any(|h| h.online == Some(false) && output.name.contains(&h.name))
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    const COL1: &str = "vid_046d&pid_0ac4&mi_03&col01";
    const COL2: &str = "vid_046d&pid_0ac4&mi_03&col02";

    fn hex(text: &str, length: usize) -> Vec<u8> {
        let mut bytes: Vec<u8> = text.split(' ').map(|b| u8::from_str_radix(b, 16).unwrap()).collect();
        bytes.resize(length, 0);
        bytes
    }
    fn said(from: &str, text: &str) -> What {
        What::Message { from: from.into(), bytes: hex(text, if from == COL1 { 5 } else { 20 }), times: 1 }
    }
    fn recording(steps: &[(&str, Vec<What>)]) -> Recording {
        let mut r = Recording { mic: true, ..Recording::default() };
        for (id, events) in steps {
            r.steps.push(Step { id: id.to_string(), pressed: None, events: Vec::new(), overflow: false });
            events.iter().for_each(|e| r.add(1.0, e.clone()));
        }
        r
    }

    /// What the owner's G535 receiver said by itself on 2026-12-25 (the poll's answers left out), G HUB's traffic included.
    fn g535() -> Recording {
        let off = || vec![said(COL1, "01 00 05 00 00"), said(COL2, "11 ff 05 00")];
        let on = || vec![said(COL1, "01 00 05 00 00"), said(COL1, "01 00 05 00 0f"), said(COL2, "11 ff 05 00 0f 70 11"), said(COL2, "11 ff 00 1b 04 02 c9"), said(COL2, "11 ff 05 0b 0f 70 01"), said(COL2, "11 ff 04 0b")];
        let mut off2 = off();
        off2.push(said(COL2, "11 ff ff 05 0b 02"));
        recording(&[("normal", vec![]), ("off1", off()), ("on1", on()), ("off2", off2), ("on2", on()), ("in1", vec![said(COL2, "11 ff 05 00 0f 74 07")]), ("out1", vec![]), ("in2", vec![said(COL2, "11 ff 05 00 0f 95 07"), said(COL2, "11 ff 05 00 10 61 03")]), ("out2", vec![])])
    }

    #[test]
    fn learns_a_real_receiver() {
        let r = g535();
        let learned = r.learn("Logitech G535 Gaming Headset").unwrap();
        assert_eq!((&learned.charging, &learned.battery), (&None, &None), "it says nothing when the charger comes out, and declares no battery");
        let rule = learned.power.unwrap();
        assert_eq!((rule.off.from.as_str(), &rule.off.bytes), (COL2, &hex("11 ff 05 00", 20)));
        assert_eq!(rule.on.bytes, hex("11 ff 05 00", 4));
        // Another day, another battery level: still on. And G HUB asking while it is off changes nothing.
        assert_eq!(rule.read(COL2, &hex("11 ff 05 00 10 61 03", 20)), Some(true));
        assert_eq!(rule.read(COL2, &hex("11 ff ff 05 0b 02", 20)), None);
        assert_eq!(rule.read(COL1, &hex("11 ff 05 00", 20)), None);
        assert!(!r.windows_follows() && !r.mic_follows());
    }

    #[test]
    fn learns_nothing_it_did_not_see_twice() {
        let (off, on) = (|| said(COL1, "aa 01 00"), || said(COL1, "aa 01 01"));
        let steps = |normal, off1, on1, off2, on2| recording(&[("normal", normal), ("off1", off1), ("on1", on1), ("off2", off2), ("on2", on2)]);
        assert!(steps(vec![], vec![off()], vec![on()], vec![off()], vec![on()]).learn("X").is_some());
        assert_eq!(steps(vec![], vec![off()], vec![on()], vec![], vec![on()]).learn("X"), None, "off came once");
        assert_eq!(steps(vec![], vec![off()], vec![], vec![off()], vec![]).learn("X"), None, "never says it is back: sound would stay away");
        assert_eq!(steps(vec![off()], vec![off()], vec![on()], vec![off()], vec![on()]).learn("X"), None, "also said while it was on");
        assert_eq!(steps(vec![], vec![], vec![], vec![], vec![]).learn("X"), None);
        assert_eq!(recording(&[("normal", vec![]), ("off1", vec![off()])]).learn("X"), None, "stopped halfway");
        let mut flood = steps(vec![], vec![off()], vec![on()], vec![off()], vec![on()]);
        flood.steps[1].overflow = true;
        assert_eq!(flood.learn("X"), None);
        // Two messages with nothing in common.
        let apart = steps(vec![], vec![off()], vec![said(COL2, "07 b5")], vec![off()], vec![said(COL2, "07 b5")]).learn("X").unwrap();
        assert_eq!(apart.power.unwrap().on.from, COL2);
    }

    /// On and off twice without a word, then the charger in and out twice.
    fn charger(first: [&str; 2], second: [&str; 2]) -> Recording {
        let one = |text: &str| vec![said(COL2, text)];
        recording(&[("normal", vec![]), ("off1", vec![]), ("on1", vec![]), ("off2", vec![]), ("on2", vec![]), ("in1", one(first[0])), ("out1", one(first[1])), ("in2", one(second[0])), ("out2", one(second[1]))])
    }

    #[test]
    fn learns_charging_by_itself() {
        let rule = charger(["aa 02 01 4e", "aa 02 00 4e"], ["aa 02 01 4e", "aa 02 00 4e"]).learn("X").unwrap();
        assert_eq!((&rule.power, &rule.battery), (&None, &None), "only what was seen");
        let charging = rule.charging.unwrap();
        assert_eq!((charging.kind.bytes.as_slice(), charging.at, charging.value), ([0xaa, 0x02].as_slice(), 2, 1));
        // The level behind a state may differ by the second time; the state may be one bit of a flags byte.
        assert_eq!(charger(["aa 02 91 00 4e", "aa 02 81 00 4e"], ["aa 02 91 00 50", "aa 02 81 00 4f"]).learn("X").unwrap().charging.unwrap().at, 2);
    }

    #[test]
    fn a_rising_voltage_is_not_a_charging_sign() {
        assert_eq!(charger(["aa 02 0f f0", "aa 02 0e 70"], ["aa 02 0f f5", "aa 02 0e 74"]).learn("X"), None, "two bytes of millivolts");
        assert_eq!(charger(["aa 02 5a", "aa 02 4e"], ["aa 02 5a", "aa 02 4e"]).learn("X"), None, "a level that jumps on the charger");
        assert_eq!(charger(["aa 02 01", "aa 02 01"], ["aa 02 01", "aa 02 01"]).learn("X"), None, "never says it is out");
        let mut once = charger(["aa 02 01", "aa 02 00"], ["aa 02 01", "aa 02 00"]);
        once.steps.truncate(7);
        assert_eq!(once.learn("X"), None, "once is not enough");
    }

    #[test]
    fn reads_a_battery_level_the_device_declares() {
        // Report 3: two bytes of a vendor page, then Battery Strength 0 to 100. Report 4: the same as a feature, which would have to be asked for.
        let descriptor = [0x06, 0x00, 0xff, 0x09, 0x01, 0xa1, 0x01, 0x85, 0x03, 0x15, 0x00, 0x26, 0xff, 0x00, 0x75, 0x08, 0x95, 0x02, 0x09, 0x01, 0x81, 0x02, 0x05, 0x06, 0x09, 0x20, 0x25, 0x64, 0x95, 0x01, 0x81, 0x02, 0x85, 0x04, 0x09, 0x20, 0xb1, 0x02, 0xc0];
        let levels = battery_fields(COL2, &descriptor);
        assert_eq!(levels, [Level { kind: Sign { from: COL2.into(), bytes: vec![3] }, at: 3, min: 0, max: 100 }]);
        assert!(battery_fields(COL2, &descriptor[..25]).is_empty(), "cut short");
        let with = |text| Recording { levels: levels.clone(), ..recording(&[("normal", vec![said(COL2, text)])]) };
        assert_eq!(with("03 01 02").learn("X"), None, "declared, never filled in");
        assert_eq!(with("04 01 02 40").learn("X"), None, "another report");
        let rule = with("03 01 02 40").learn("X").unwrap();
        assert!(rule.power.is_none() && rule.charging.is_none());
        let mut known = Heard::default();
        rule.hear(COL2, &hex("03 00 00 14", 20), &mut known);
        assert_eq!(known.battery, Some(0.2));
        rule.hear(COL2, &hex("03 00 00 65", 20), &mut known);
        assert_eq!(known.battery, Some(0.2), "101 of 100 says nothing");
    }

    #[test]
    fn a_headset_that_is_off_keeps_no_level() {
        let mut rule = g535().learn("X").unwrap();
        rule.battery = Some(Level { kind: Sign { from: COL1.into(), bytes: vec![1] }, at: 4, min: 0, max: 100 });
        let mut known = Heard::default();
        rule.hear(COL1, &hex("01 00 05 00 32", 5), &mut known);
        assert_eq!(known.battery, Some(0.5));
        rule.hear(COL2, &hex("11 ff 05 00", 20), &mut known);
        assert_eq!((known.online, known.battery), (Some(false), None));
    }

    #[test]
    fn windows_and_the_microphone_count_only_both_times() {
        let listed = |listed| vec![What::Listed { listed }, What::Mic { silent: !listed }];
        let r = recording(&[("normal", vec![]), ("off1", listed(false)), ("on1", listed(true)), ("off2", listed(false)), ("on2", listed(true))]);
        assert!(r.windows_follows() && r.mic_follows());
        let once = recording(&[("normal", vec![]), ("off1", listed(false)), ("on1", listed(true)), ("off2", vec![]), ("on2", vec![])]);
        assert!(!once.windows_follows() && !once.mic_follows());
    }

    #[test]
    fn a_step_shows_its_first_message_and_starts_over_clean() {
        let watch = Arc::new(Watch { recording: Mutex::new((g535(), Instant::now())), stop: AtomicBool::new(false) });
        let check = Check { watch, output_name: "X".into() };
        assert!(check.live().is_empty());
        check.step("in2");
        check.watch.recording.lock().unwrap().0.add(1.0, said(COL2, "11 ff 05 00 0f 95 07"));
        assert_eq!(check.live().len(), 1);
        check.pressed();
        check.step("out2");
        assert!(check.live().is_empty());
        let r = check.findings().recording;
        assert_eq!((r.steps.len(), r.steps.last().unwrap().pressed), (9, None));
    }

    #[test]
    fn a_collection_is_named_without_the_port_or_an_address() {
        assert_eq!(collection(r"\\?\HID#VID_046D&PID_0AC4&MI_03&Col02#8&1a2b&0&0001#{4d1e55b2}").as_deref(), Some(COL2));
        assert_eq!(collection(r"\\?\hid#{00001812-0000-1000-8000-00805f9b34fb}_dev_vid&02046d_pid&b023_rev&0014_aabbccddeeff#9&1"), None);
    }

    struct Toy(Arc<Mutex<Vec<Result<(String, Vec<u8>), String>>>>);
    impl Receiver for Toy {
        fn read(&mut self, _: Duration) -> Result<Option<(String, Vec<u8>)>, String> {
            std::thread::sleep(Duration::from_millis(2));
            self.0.lock().unwrap().pop().transpose()
        }
    }
    impl Receivers for Toy {
        type Link = Toy;
        fn open(&mut self, wanted: &dyn Fn(&str) -> bool) -> Option<Toy> {
            wanted(COL2).then(|| Toy(self.0.clone()))
        }
    }

    #[test]
    fn sound_leaves_a_learned_headset_and_an_unknown_one_counts_as_on() {
        let (changed, changes) = std::sync::mpsc::channel();
        let learned = Learned::new(move || changed.send(()).unwrap());
        let wire: Arc<Mutex<Vec<Result<(String, Vec<u8>), String>>>> = Arc::default();
        let output = |name: &str| DeviceInfo { id: "x".into(), name: name.into(), channels: 2, sample_rate: 48000, spatial: false };
        let (headset, speakers) = (output("Headset Earphone (3- G535)"), output("Speakers (Realtek)"));
        let rule = g535().learn("G535").unwrap();
        let off = rule.power.as_ref().unwrap().off.bytes.clone();
        let mut known = rule.clone();
        known.output_name = crate::headsets::ALL[0].output_name.into();
        learned.set_rules(vec![rule.clone(), known], || Toy(wire.clone()));
        assert_eq!(learned.heard(), [Heard { name: "G535".into(), ..Heard::default() }], "a headset with a table keeps to its table");
        assert!(learned.is_on(&headset));
        let say = |message| {
            wire.lock().unwrap().push(message);
            changes.recv_timeout(Duration::from_secs(2)).unwrap();
        };
        say(Ok((COL2.into(), off.clone())));
        assert!(!learned.is_on(&headset) && learned.is_on(&speakers));
        learned.set_rules(vec![rule.clone()], || Toy(wire.clone()));
        assert!(!learned.is_on(&headset), "the same rules again forget nothing");
        say(Ok((COL2.into(), hex("11 ff 05 00 0f 95 01", 20))));
        assert!(learned.is_on(&headset));
        say(Ok((COL2.into(), off.clone())));
        say(Err("unplugged".into()));
        assert!(learned.is_on(&headset), "unknown again");
        learned.set_rules(vec![], || Toy(wire.clone()));
        assert!(learned.heard().is_empty());
    }
}
