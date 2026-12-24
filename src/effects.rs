//! Effects that sit before an EQ: a compressor, on the mic and on every channel, and a pitch shifter
//! for the mic. Pure arithmetic on samples, no Windows in here, so it can be tested anywhere.

/// What the UI and an agent set. 0 cents is off, whatever `on` says.
#[derive(Debug, Clone, Copy, PartialEq, Default, serde::Serialize, serde::Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PitchSettings {
    pub on: bool,
    /// Hundredths of a semitone. The app offers -300 to +300; the shifter is good for an octave each way.
    pub cents: f32,
}

const MIN_LAG: usize = 120; // 400 Hz: no voice's period is shorter than it needs to be
const MAX_LAG: usize = 685; // 70 Hz, a very low voice
const MATCH: usize = 640; // how much of the past has to look alike at both ends of a splice
const FADE: usize = 256; // 5.3 ms
const RING: usize = 4096; // more than FLOOR + MAX_LAG (twice) + MATCH, a power of two
const SMOOTH: f32 = 1.0 / 480.0; // switching on and off fades over 10 ms

/// Shifts the voice by reading a delay line slower or faster than it is written. The reading place
/// drifts away from the newest sample (lower) or towards it (higher), and before it runs out it
/// jumps by a stretch in which the voice repeats itself, crossfaded, so the splice falls on the
/// same point of the wave. The formants move with the pitch: lower also sounds like a bigger person.
///
/// The delay swings between `floor` and `floor` + 14 ms, and nothing is computed ahead. Off costs no delay.
pub struct Pitch {
    ring: Vec<f32>,
    at: usize,
    /// How far behind the newest sample the voice is read, and the place it is fading away from.
    delay: f64,
    old: f64,
    fade: usize,
    /// How alike the two places are, 0 to 1: it sets how the crossfade keeps the level.
    alike: f32,
    ratio: f64,
    target: f32,
    wet: f32,
}

impl Pitch {
    pub fn new(settings: &PitchSettings) -> Pitch {
        let mut p = Pitch { ring: vec![0.0; RING], at: 0, delay: 2.0, old: 2.0, fade: 0, alike: 0.0, ratio: 1.0, target: 0.0, wet: 0.0 };
        p.retune(settings);
        p.wet = p.target;
        p.delay = p.floor();
        p
    }

    pub fn retune(&mut self, s: &PitchSettings) {
        let cents = s.cents.clamp(-1200.0, 1200.0);
        let on = s.on && cents != 0.0;
        self.target = if on { 1.0 } else { 0.0 };
        if on {
            self.ratio = 2f64.powf(cents as f64 / 1200.0);
        } // switched off, the old shift fades out as it was
    }

    /// The least delay: going up, the place being faded out must not overtake the newest sample.
    fn floor(&self) -> f64 {
        2.0 + FADE as f64 * (self.ratio - 1.0).max(0.0)
    }

    fn past(&self, delay: usize) -> f32 {
        self.ring[self.at.wrapping_sub(delay) & (RING - 1)]
    }

    /// The voice `delay` samples ago, between samples by a 4-point Hermite curve.
    fn read(&self, delay: f64) -> f32 {
        let i = delay as usize;
        let t = (delay - i as f64) as f32;
        let (a, b, c, d) = (self.past(i - 1), self.past(i), self.past(i + 1), self.past(i + 2));
        let (c1, c2, c3) = (0.5 * (c - a), a - 2.5 * b + 2.0 * c - 0.5 * d, 0.5 * (d - a) + 1.5 * (b - c));
        ((c3 * t + c2) * t + c1) * t + b
    }

    /// Correlation of the voice before two delays, -1 to 1, on every `step`th sample.
    fn likeness(&self, a: usize, b: usize, step: usize) -> f32 {
        let (mut ab, mut aa, mut bb) = (0f32, 1e-9f32, 1e-9f32);
        for i in (0..MATCH).step_by(step) {
            let (x, y) = (self.past(a + i), self.past(b + i));
            ab += x * y;
            aa += x * x;
            bb += y * y;
        }
        ab / (aa * bb).sqrt()
    }

    /// Jumps by the stretch after which the voice looks most like itself.
    fn splice(&mut self) {
        let from = self.delay as usize;
        let up = self.ratio > 1.0;
        let to = |lag: usize| if up { from + lag } else { from - lag };
        // Long enough that the next jump isn't due before this fade is over. Several periods of a
        // higher voice fit, and the longest of equals is best: fewer splices.
        let least = MIN_LAG.max((FADE as f64 * (self.ratio - 1.0).abs()) as usize + 8);
        let most = if up { MAX_LAG } else { MAX_LAG.min(from - 2) };
        let score = |lag: usize, step: usize| self.likeness(from, to(lag), step) + 0.02 * lag as f32 / MAX_LAG as f32;
        let best = |lags: &mut dyn Iterator<Item = usize>, step: usize| lags.map(|l| (l, score(l, step))).max_by(|a, b| a.1.total_cmp(&b.1)).map(|b| b.0);
        let rough = best(&mut (least..=most).step_by(3), 4).unwrap_or(least);
        let lag = best(&mut (rough.saturating_sub(3).max(least)..=(rough + 3).min(most)), 1).unwrap_or(rough);
        self.alike = self.likeness(from, to(lag), 1).clamp(0.0, 1.0);
        self.old = self.delay;
        self.delay = if up { self.delay + lag as f64 } else { self.delay - lag as f64 };
        self.fade = FADE;
    }

    pub fn process(&mut self, voice: &mut [f32]) {
        for x in voice.iter_mut() {
            self.at = (self.at + 1) & (RING - 1);
            self.ring[self.at] = *x;
            if self.wet == 0.0 {
                if self.target == 0.0 {
                    continue;
                }
                (self.delay, self.fade) = (self.floor(), 0);
            }
            self.wet += (self.target - self.wet).clamp(-SMOOTH, SMOOTH);
            let drift = 1.0 - self.ratio;
            self.delay = (self.delay + drift).max(1.0);
            self.old = (self.old + drift).max(1.0);
            if self.fade == 0 && (drift > 0.0 && self.delay > self.floor() + MAX_LAG as f64 || drift < 0.0 && self.delay < self.floor()) {
                self.splice();
            }
            let mut shifted = self.read(self.delay);
            if self.fade > 0 {
                let out = 0.5 - 0.5 * (std::f32::consts::PI * self.fade as f32 / FADE as f32).cos();
                let keep = 1.0 / (out * out + (1.0 - out) * (1.0 - out) + 2.0 * self.alike * out * (1.0 - out)).sqrt();
                shifted = keep * (shifted * (1.0 - out) + self.read(self.old) * out);
                self.fade -= 1;
            }
            *x += self.wet * (shifted - *x);
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, serde::Serialize, serde::Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CompressorSettings {
    pub on: bool,
    /// Above this the sound is turned down, -40 to 0 dBFS. The ranges are COMPRESSOR_LIMITS in store.ts too.
    pub threshold_db: f32,
    /// 1 does nothing, 10 is the firmest.
    pub ratio: f32,
    /// 0.1 to 100 ms.
    pub attack_ms: f32,
    /// 10 to 1000 ms.
    pub release_ms: f32,
    /// Added afterwards, 0 to 10 dB.
    pub makeup_db: f32,
}

impl Default for CompressorSettings {
    fn default() -> Self {
        CompressorSettings { on: false, threshold_db: -24.0, ratio: 2.5, attack_ms: 5.0, release_ms: 120.0, makeup_db: 5.0 }
    }
}

const KNEE_DB: f32 = 6.0;
const DETECT_FROM_HZ: f32 = 80.0; // rumble and breath pops below this don't pump the sound

/// A peak compressor with a soft knee. The loudest of a frame's channels sets the gain of all of them, so
/// the stereo image stays where it is. No look-ahead: it adds no delay.
pub struct Compressor {
    s: CompressorSettings,
    rate: f32,
    attack: f32,
    release: f32,
    /// Turned down by this many dB now, before and after the attack is applied.
    held: f32,
    reduction: f32,
    makeup: f32,
    /// What lies below DETECT_FROM_HZ, per channel.
    rumble: Vec<f32>,
    channels: usize,
    wet: f32,
    /// The loudest the detector saw since `take_input` last ran, linear: measured whether or not it is on.
    input: f32,
}

/// The share of the way a one-pole filter goes per sample to settle within `ms`.
fn per_sample(ms: f32, rate: f32) -> f32 {
    1.0 - (-1000.0 / (ms * rate)).exp()
}

impl Compressor {
    pub fn new(settings: &CompressorSettings, rate: f32, channels: usize) -> Compressor {
        let mut c = Compressor { s: *settings, rate, attack: 0.0, release: 0.0, held: 0.0, reduction: 0.0, makeup: 0.0, rumble: vec![0.0; channels], channels, wet: 0.0, input: 0.0 };
        c.retune(settings);
        (c.wet, c.makeup) = (c.target(), c.s.makeup_db);
        c
    }

    pub fn retune(&mut self, s: &CompressorSettings) {
        self.s = CompressorSettings {
            on: s.on,
            threshold_db: s.threshold_db.clamp(-40.0, 0.0),
            ratio: s.ratio.clamp(1.0, 10.0),
            attack_ms: s.attack_ms.clamp(0.1, 100.0),
            release_ms: s.release_ms.clamp(10.0, 1000.0),
            makeup_db: s.makeup_db.clamp(0.0, 10.0),
        };
        self.attack = per_sample(self.s.attack_ms, self.rate);
        self.release = per_sample(self.s.release_ms, self.rate);
    }

    fn target(&self) -> f32 {
        if self.s.on { 1.0 } else { 0.0 }
    }

    /// How far a level is to be turned down, in dB.
    fn wanted(&self, level_db: f32) -> f32 {
        let over = level_db - self.s.threshold_db;
        let slope = 1.0 - 1.0 / self.s.ratio;
        if over <= -KNEE_DB / 2.0 {
            0.0
        } else if over < KNEE_DB / 2.0 {
            slope * (over + KNEE_DB / 2.0).powi(2) / (2.0 * KNEE_DB)
        } else {
            slope * over
        }
    }

    /// The loudest peak its detector saw (above DETECT_FROM_HZ, at its input) since the last call,
    /// linear. Measured when off too: the mic's voice setup reads it before it switches anything on.
    pub fn take_input(&mut self) -> f32 {
        std::mem::take(&mut self.input)
    }

    /// Returns the most the sound was turned down in this stretch, in dB.
    pub fn process(&mut self, interleaved: &mut [f32]) -> f32 {
        let (target, detect) = (self.target(), 1.0 - (-2.0 * std::f32::consts::PI * DETECT_FROM_HZ / self.rate).exp());
        let off = target == 0.0 && self.wet == 0.0;
        if off {
            (self.held, self.reduction) = (0.0, 0.0);
        }
        let mut most = 0f32;
        for frame in interleaved.chunks_exact_mut(self.channels) {
            let mut peak = 1e-6f32;
            for (x, low) in frame.iter().zip(&mut self.rumble) {
                *low += (*x - *low) * detect;
                peak = peak.max((*x - *low).abs());
            }
            self.input = self.input.max(peak);
            if off {
                continue; // only measured: the sound is left as it is
            }
            self.wet += (target - self.wet).clamp(-SMOOTH, SMOOTH);
            self.makeup += (self.s.makeup_db - self.makeup) * SMOOTH;
            let wanted = self.wanted(20.0 * peak.log10());
            // The release first, then the attack over it, so a wave's zero crossings don't let go.
            self.held = if wanted > self.held { wanted } else { self.held + (wanted - self.held) * self.release };
            let speed = if self.held > self.reduction { self.attack } else { 1.0 }; // `held` already eases down
            self.reduction += (self.held - self.reduction) * speed;
            most = most.max(self.reduction);
            let gain = 1.0 + self.wet * (10f32.powf((self.makeup - self.reduction) / 20.0) - 1.0);
            frame.iter_mut().for_each(|x| *x *= gain);
        }
        most * self.wet
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::f32::consts::PI;

    const RATE: usize = 48000;

    /// Something like a sung vowel: a fundamental and falling harmonics.
    fn vowel(hz: f32, n: usize) -> Vec<f32> {
        (0..n).map(|i| (1..12).map(|h| (2.0 * PI * hz * h as f32 * i as f32 / RATE as f32).sin() / h as f32).sum::<f32>() * 0.2).collect()
    }

    fn in_frames(voice: &mut [f32], mut f: impl FnMut(&mut [f32])) {
        voice.chunks_mut(480).for_each(|c| f(c));
    }

    /// Energy at one frequency (Goertzel, Hann window), linear.
    fn at(s: &[f32], hz: f32) -> f32 {
        let (mut re, mut im) = (0f64, 0f64);
        for (i, &x) in s.iter().enumerate() {
            let w = 0.5 - 0.5 * (2.0 * std::f64::consts::PI * i as f64 / s.len() as f64).cos();
            let t = 2.0 * std::f64::consts::PI * hz as f64 * i as f64 / RATE as f64;
            re += x as f64 * w * t.cos();
            im += x as f64 * w * t.sin();
        }
        ((re * re + im * im).sqrt() * 4.0 / s.len() as f64) as f32
    }

    fn rms(s: &[f32]) -> f32 {
        (s.iter().map(|x| x * x).sum::<f32>() / s.len() as f32).sqrt()
    }

    fn shift(voice: &[f32], semitones: f32) -> Vec<f32> {
        let mut p = Pitch::new(&PitchSettings { on: true, cents: semitones * 100.0 });
        let mut out = voice.to_vec();
        in_frames(&mut out, |f| p.process(f));
        out
    }

    #[test]
    fn the_pitch_lands_where_it_was_asked_to() {
        for hz in [85.0, 120.0, 210.0] {
            for semitones in [-12.0, -4.0, -1.5, -0.5, 3.0, 12.0] {
                let out = shift(&vowel(hz, RATE), semitones);
                let tail = &out[RATE / 2..];
                let want = hz * 2f32.powf(semitones / 12.0);
                // 40 places from 2 semitones below to 2 above, a tenth of a semitone apart.
                let best = (-20..=20).map(|i| want * 2f32.powf(i as f32 / 120.0)).map(|f| (f, at(&tail[..9600], f))).max_by(|a, b| a.1.total_cmp(&b.1)).unwrap().0;
                assert!((best / want).log2().abs() * 12.0 < 0.11, "{hz} Hz by {semitones}: {best} Hz, not {want}");
                let level = 20.0 * (rms(tail) / rms(&vowel(hz, RATE))).log10();
                assert!(level.abs() < 1.0, "{hz} Hz by {semitones}: level changed {level} dB");
            }
        }
    }

    /// A splice off the wave's own period would show as a jump between two samples or as energy between the harmonics.
    #[test]
    fn splices_do_not_click() {
        for semitones in [-5.0, -0.5, 4.0] {
            let tone: Vec<f32> = (0..RATE).map(|i| 0.5 * (2.0 * PI * 130.0 * i as f32 / RATE as f32).sin()).collect();
            let out = shift(&tone, semitones);
            let steepest = |s: &[f32]| s.windows(2).fold(0f32, |m, w| m.max((w[1] - w[0]).abs()));
            let ratio = 2f32.powf(semitones / 12.0);
            assert!(steepest(&out[4800..]) < steepest(&tone) * ratio * 1.1, "{semitones}: {} against {}", steepest(&out[4800..]), steepest(&tone) * ratio);
        }
    }

    #[test]
    fn the_shift_stays_inside_its_delay() {
        for semitones in [-12.0, -3.0, -0.5, 0.5, 3.0, 12.0] {
            let mut p = Pitch::new(&PitchSettings { on: true, cents: semitones * 100.0 });
            let mut noise = 1u32;
            let (mut most, mut sum) = (0f64, 0f64);
            for i in 0..RATE * 2 {
                noise ^= noise << 13;
                noise ^= noise >> 17;
                noise ^= noise << 5;
                // Half voice, half hiss, where nothing repeats.
                let mut x = [if (i / 9600) % 2 == 0 { (2.0 * PI * 100.0 * i as f32 / RATE as f32).sin() } else { noise as f32 / u32::MAX as f32 - 0.5 }];
                p.process(&mut x);
                assert!(x[0].is_finite() && x[0].abs() < 2.0);
                assert!(p.delay >= 1.0 && p.old >= 1.0, "{semitones}: read ahead of the voice");
                most = most.max(p.delay);
                sum += p.delay;
            }
            println!("{semitones:+} semitones: {:.1} ms on average, {:.1} ms at most", sum / (RATE * 2) as f64 / 48.0, most / 48.0);
            assert!(most < 26.0 * 48.0, "{semitones}: {most}");
        }
    }

    #[test]
    fn off_is_bit_for_bit_the_same_voice() {
        let voice = vowel(110.0, 9600);
        for s in [PitchSettings { on: false, cents: -50.0 }, PitchSettings { on: true, cents: 0.0 }] {
            let (mut out, mut p) = (voice.clone(), Pitch::new(&s));
            p.process(&mut out);
            assert_eq!(out, voice);
        }
        let (mut out, mut c) = (voice.clone(), Compressor::new(&CompressorSettings::default(), RATE as f32, 1));
        assert_eq!(c.process(&mut out), 0.0);
        assert_eq!(out, voice);
    }

    #[test]
    fn switching_either_one_while_talking_does_not_click() {
        let voice: Vec<f32> = (0..RATE).map(|i| 0.4 * (2.0 * PI * 110.0 * i as f32 / RATE as f32).sin()).collect();
        let steepest = |s: &[f32]| s.windows(2).fold(0f32, |m, w| m.max((w[1] - w[0]).abs()));
        let mut on = PitchSettings { on: true, cents: -400.0 };
        let (mut p, mut out, mut n) = (Pitch::new(&PitchSettings::default()), voice.clone(), 0);
        in_frames(&mut out, |f| {
            n += 1;
            if n % 13 == 0 {
                p.retune(&on);
                on.on = !on.on;
            }
            p.process(f);
        });
        assert!(steepest(&out) < steepest(&voice) * 1.25, "pitch: {} against {}", steepest(&out), steepest(&voice));
        let mut on = CompressorSettings { on: true, makeup_db: 0.0, ..Default::default() };
        let (mut c, mut out, mut n) = (Compressor::new(&CompressorSettings::default(), RATE as f32, 1), voice.clone(), 0);
        in_frames(&mut out, |f| {
            n += 1;
            if n % 13 == 0 {
                c.retune(&on);
                on.on = !on.on;
            }
            c.process(f);
        });
        assert!(steepest(&out) < steepest(&voice) * 1.25, "compressor: {} against {}", steepest(&out), steepest(&voice));
    }

    /// Peak of a settled tone through the compressor, in dBFS.
    fn settled(s: CompressorSettings, hz: f32, level_db: f32) -> f32 {
        let amp = 10f32.powf(level_db / 20.0);
        let mut out: Vec<f32> = (0..RATE).map(|i| amp * (2.0 * PI * hz * i as f32 / RATE as f32).sin()).collect();
        Compressor::new(&s, RATE as f32, 1).process(&mut out);
        20.0 * out[RATE / 2..].iter().fold(0f32, |m, x| m.max(x.abs())).log10()
    }

    #[test]
    fn the_compressor_follows_its_ratio() {
        let s = CompressorSettings { on: true, threshold_db: -24.0, ratio: 4.0, makeup_db: 0.0, ..Default::default() };
        assert!((settled(s, 1000.0, -40.0) + 40.0).abs() < 0.1, "quiet passes");
        assert!((settled(s, 1000.0, -8.0) + 20.0).abs() < 0.7, "16 dB over becomes 4: {}", settled(s, 1000.0, -8.0));
        assert!((settled(CompressorSettings { ratio: 10.0, ..s }, 1000.0, -8.0) + 22.4).abs() < 0.7, "the firmest: 16 dB over becomes 1.6");
        assert_eq!(settled(CompressorSettings { ratio: 1000.0, ..s }, 1000.0, -8.0), settled(CompressorSettings { ratio: 10.0, ..s }, 1000.0, -8.0), "no firmer than 10:1");
        assert!((settled(CompressorSettings { ratio: 1.0, ..s }, 1000.0, -8.0) + 8.0).abs() < 0.1, "1:1 does nothing");
        assert!((settled(CompressorSettings { makeup_db: 6.0, ..s }, 1000.0, -40.0) + 34.0).abs() < 0.1, "makeup lifts the quiet parts");
    }

    /// The voice setup's measurement: a known tone reads its own level, on or off, below 80 Hz less,
    /// and reading it changes nothing in the sound.
    #[test]
    fn the_input_is_measured_on_or_off() {
        let tone = |hz: f32| -> Vec<f32> { (0..RATE).map(|i| 0.1 * (2.0 * PI * hz * i as f32 / RATE as f32).sin()).collect() };
        let read = |s: CompressorSettings, hz: f32| {
            let mut c = Compressor::new(&s, RATE as f32, 1);
            let (mut out, mut most, mut n) = (tone(hz), 0f32, 0);
            in_frames(&mut out, |f| {
                c.process(f);
                n += 1;
                let peak = c.take_input();
                if n > 10 {
                    most = most.max(peak); // after the detector's own onset, 100 ms
                }
            });
            (20.0 * most.log10(), out)
        };
        let off = CompressorSettings::default();
        let on = CompressorSettings { on: true, threshold_db: -40.0, ratio: 8.0, makeup_db: 12.0, ..off };
        let (off_db, off_out) = read(off, 1000.0);
        let (on_db, on_out) = read(on, 1000.0);
        assert!((off_db + 20.0).abs() < 0.2, "-20 dBFS at 1 kHz reads {off_db} with the compressor off");
        assert!((on_db + 20.0).abs() < 0.2, "and {on_db} with it on: measured before it acts");
        assert_eq!(off_out, tone(1000.0), "off, measuring leaves the sound bit for bit as it was");
        let mut unread = tone(1000.0);
        let mut c = Compressor::new(&on, RATE as f32, 1);
        in_frames(&mut unread, |f| { c.process(f); });
        assert_eq!(on_out, unread, "on, reading the measurement doesn't change what it does");
        assert!(read(off, 50.0).0 < -23.0, "50 Hz, below the detector, reads lower: {}", read(off, 50.0).0);
        let mut c = Compressor::new(&off, RATE as f32, 1);
        c.process(&mut tone(1000.0));
        c.take_input();
        assert_eq!(c.take_input(), 0.0, "reading starts it over");
    }

    #[test]
    fn both_sides_are_turned_down_together() {
        // The settings until issue #22, so the numbers below still hold.
        let s = CompressorSettings { on: true, threshold_db: -24.0, ratio: 4.0, makeup_db: 0.0, ..Default::default() };
        let mut out: Vec<f32> = (0..RATE).flat_map(|i| { let x = (2.0 * PI * 500.0 * i as f32 / RATE as f32).sin(); [0.8 * x, 0.02 * x] }).collect();
        Compressor::new(&s, RATE as f32, 2).process(&mut out);
        let peak = |side: usize| out[RATE..].iter().skip(side).step_by(2).fold(0f32, |m, x| m.max(x.abs()));
        assert!(peak(0) < 0.2, "the loud side is turned down: {}", peak(0));
        assert!((peak(0) / peak(1) - 40.0).abs() < 1.0, "and the quiet side with it: {}", peak(0) / peak(1));
    }

    #[test]
    fn attack_and_release_take_their_time() {
        // 30 dB over at 10:1 is turned down by 27 dB once settled.
        let s = CompressorSettings { on: true, threshold_db: -30.0, ratio: 10.0, attack_ms: 20.0, release_ms: 200.0, makeup_db: 0.0, ..Default::default() };
        let mut c = Compressor::new(&s, RATE as f32, 1);
        let mut tone = |ms: usize, amp: f32| {
            let mut x: Vec<f32> = (0..48 * ms).map(|i| amp * (2.0 * PI * 1000.0 * i as f32 / RATE as f32).sin()).collect();
            c.process(&mut x);
            c.reduction
        };
        let after = tone(20, 1.0);
        assert!((after / 27.0 - 0.63).abs() < 0.06, "63 % after the attack time: {after} of 27 dB");
        tone(500, 1.0);
        let after = tone(200, 0.0);
        assert!((after / 27.0 - 0.37).abs() < 0.06, "37 % left after the release time: {after} of 27 dB");
    }
}
