//! RNNoise (`nnnoiseless`) noise removal, shared by the mic (`mic.rs`) and the Chat channel
//! (`native.rs`, `wasapi.rs`): one 480-sample frame at a time, the strength's share of the raw
//! sound added back, and a gate that turns the pauses down further.

use nnnoiseless::DenoiseState;
use std::collections::VecDeque;

pub const FRAME: usize = DenoiseState::FRAME_SIZE; // 480 samples, 10 ms at 48 kHz
/// RNNoise is trained at 48 kHz and runs only at that rate.
pub const RATE: u32 = 48000;
/// Samples RNNoise's output lags its input: one frame, its overlap-add window (see the test).
pub const RNNOISE_DELAY: usize = 480;
const _: () = assert!(RNNOISE_DELAY == FRAME, "the dry line in `Denoiser` is one frame long");

/// One mono RNNoise instance and the raw sound lined up with its output.
pub struct Denoiser {
    state: Box<DenoiseState<'static>>,
    scaled: [f32; FRAME],
    /// The previous input frame: the raw sound, delayed by `RNNOISE_DELAY` to line up with the cleaned one.
    dry: [f32; FRAME],
}

impl Default for Denoiser {
    fn default() -> Self {
        Denoiser { state: DenoiseState::new(), scaled: [0.0; FRAME], dry: [0.0; FRAME] }
    }
}

impl Denoiser {
    /// One frame into `out`: RNNoise's cleaned sound (it counts in 16-bit units) with `strength`'s
    /// share of the raw sound added back, delayed to line up, or it would comb-filter against the
    /// cleaned one. Returns RNNoise's voice probability for the frame.
    pub fn process(&mut self, frame: &[f32], out: &mut [f32], strength: f32) -> f32 {
        for (s, x) in self.scaled.iter_mut().zip(frame) {
            *s = x * 32767.0;
        }
        let voice = self.state.process_frame(out, &self.scaled);
        for ((c, &x), d) in out.iter_mut().zip(frame).zip(self.dry.iter_mut()) {
            let raw = std::mem::replace(d, x);
            *c = raw + strength * (*c / 32767.0 - raw);
        }
        voice
    }
}

/// Turns the voice down further in the pauses, where RNNoise leaves a floor of residue and lets
/// keyboard and mouse clicks through (its voice detector does not call them voice). Opens at once
/// on voice, stays open `HOLD` after it so the gaps between words are left alone, then eases down.
pub struct Gate {
    gain: f32,
    hold: usize,
}

impl Default for Gate {
    fn default() -> Self {
        Gate::new()
    }
}

impl Gate {
    const OPEN_AT: f32 = 0.5; // RNNoise's voice probability
    const HOLD: usize = 25; // frames: 250 ms
    const DEPTH_DB: f32 = 15.0; // at full strength
    const RELEASE: f32 = 0.9995; // per sample: about 60 ms to close

    pub fn new() -> Gate {
        Gate { gain: 1.0, hold: 0 }
    }

    /// The floor for this frame, after counting the hold down or starting it over.
    fn floor(&mut self, voice: f32, strength: f32) -> f32 {
        if voice >= Self::OPEN_AT {
            self.hold = Self::HOLD;
        } else {
            self.hold = self.hold.saturating_sub(1);
        }
        10f32.powf(-Self::DEPTH_DB * strength / 20.0)
    }

    fn next(&mut self, floor: f32) -> f32 {
        self.gain = if self.hold > 0 { 1.0 } else { (self.gain * Self::RELEASE).max(floor) };
        self.gain
    }

    /// One frame, given RNNoise's voice probability for it; `strength` scales the depth like it scales the denoising.
    pub fn process(&mut self, frame: &mut [f32], voice: f32, strength: f32) {
        let floor = self.floor(voice, strength);
        for x in frame.iter_mut() {
            *x *= self.next(floor);
        }
    }

    /// Both sides of a stereo frame with one gain, so the picture does not lean to one side.
    pub fn process_pair(&mut self, left: &mut [f32], right: &mut [f32], voice: f32, strength: f32) {
        let floor = self.floor(voice, strength);
        for (l, r) in left.iter_mut().zip(right.iter_mut()) {
            let g = self.next(floor);
            *l *= g;
            *r *= g;
        }
    }
}

/// Frames the two sides must agree for before the second instance is let go again: two seconds.
const MERGE_AFTER: usize = 200;
/// Frames of the channel's own sound kept to bring an instance up to date by replaying them:
/// nnnoiseless's `clone` allocates, and the audio thread must not. Its longest memory, the
/// cepstrum history, is 8 frames; the pitch buffer is under 4.
const HISTORY: usize = 8;
/// Packet frames the output queue holds without growing: the 200 ms capture buffer at 48 kHz.
const MAX_PACKET: usize = 9600;
const FADE_STEP: f32 = 1.0 / FRAME as f32;

/// Noise removal on a channel's interleaved packets (the Chat channel). At strength 0 it does
/// nothing at all. Switched on, the sound comes out one frame later plus whatever the packet size
/// needs to fill whole frames (none for multiples of 480, under 480 samples otherwise), and every
/// packet still comes out the size it went in.
///
/// RNNoise is mono: identical sides (a call) go through once and are copied; sides that differ (a
/// stream, game audio) each get their own instance, with one gate driven by the more voiced side.
/// Channels past the front pair follow the right side, as the channel's mixing makes them copies of it.
pub struct ChannelDenoise {
    left: Denoiser,
    right: Denoiser,
    gate: Gate,
    /// Front left and right, waiting for a whole frame.
    input: [[f32; FRAME]; 2],
    fill: usize,
    /// Cleaned front pairs, waiting to go out.
    output: VecDeque<[f32; 2]>,
    clean: [[f32; FRAME]; 2],
    /// The last `HISTORY` left frames (both sides, while they agree), oldest at `next`.
    history: [[f32; FRAME]; HISTORY],
    next: usize,
    split: bool,
    agreeing: usize,
    /// Whether frames go through RNNoise at all: from switching on until the fade back to the raw sound is over.
    active: bool,
    /// Samples still to go before the cleaned sound is any good: the queue's delay, then `HISTORY`
    /// frames that flush whatever the instance held from before. Until then the raw sound plays.
    warm: usize,
    /// How much of the cleaned sound plays: 0 (raw) to 1, moved one frame's worth per frame.
    mix: f32,
    /// The last strength above 0, used while fading out.
    held: f32,
}

impl Default for ChannelDenoise {
    fn default() -> Self {
        ChannelDenoise {
            left: Denoiser::default(),
            right: Denoiser::default(),
            gate: Gate::new(),
            input: [[0.0; FRAME]; 2],
            fill: 0,
            output: VecDeque::with_capacity(MAX_PACKET + 2 * FRAME),
            clean: [[0.0; FRAME]; 2],
            history: [[0.0; FRAME]; HISTORY],
            next: 0,
            split: false,
            agreeing: 0,
            active: false,
            warm: 0,
            mix: 0.0,
            held: 0.0,
        }
    }
}

impl ChannelDenoise {
    /// One packet, in place: `buf` is interleaved with `ch` channels, `strength` 0 to 1. `waking`:
    /// the first packet after the channel was silent, so what is still queued is old sound.
    pub fn process(&mut self, buf: &mut [f32], ch: usize, strength: f32, waking: bool) {
        let n = buf.len() / ch.max(1);
        let on = strength > 0.0;
        if n == 0 || (!self.active && !on) {
            return; // 0 %: not touched, not delayed
        }
        if !self.active {
            // Switching on: the raw sound plays on while the instance catches up, then fades over.
            (self.active, self.mix, self.gate) = (true, 0.0, Gate::new());
            self.restart(n);
            self.warm = self.output.len() + (1 + HISTORY) * FRAME;
        } else if waking {
            if !on {
                self.active = false; // it was fading out, and the sound before the silence is over
                return;
            }
            self.flush();
            self.restart(n);
            if self.mix == 0.0 {
                self.warm = self.output.len() + (1 + HISTORY) * FRAME;
            }
        }
        if on {
            self.held = strength;
        }
        for f in buf.chunks_exact(ch) {
            self.input[0][self.fill] = f[0];
            self.input[1][self.fill] = f[1.min(ch - 1)];
            self.fill += 1;
            if self.fill == FRAME {
                self.frame(self.held, ch > 1);
                self.fill = 0;
            }
        }
        if self.output.len() < n {
            // The packets changed size and this one is not covered: up to the most any size needs, at
            // once, so this is one short gap and the delay does not creep up packet after packet.
            let short = (FRAME - 1 + n - self.fill) - self.output.len();
            (0..short).for_each(|_| self.output.push_front([0.0; 2]));
        }
        for f in buf.chunks_exact_mut(ch) {
            let y = self.output.pop_front().unwrap_or([0.0; 2]);
            if self.warm > 0 {
                self.warm -= 1;
            } else if on {
                self.mix = (self.mix + FADE_STEP).min(1.0);
            } else {
                self.mix = (self.mix - FADE_STEP).max(0.0);
            }
            let mix = self.mix;
            let blend = |x: f32, y: f32| if mix == 1.0 { y } else if mix == 0.0 { x } else { x + (y - x) * mix };
            f[0] = blend(f[0], y[0]);
            for x in f[1..].iter_mut() {
                *x = blend(*x, y[1]);
            }
        }
        if !on && self.mix == 0.0 {
            self.active = false;
        }
    }

    /// Empties the queues and fills the output with the delay this packet size needs: whole frames
    /// leave at most `FRAME - gcd` samples waiting, so that much in hand always covers a packet.
    fn restart(&mut self, n: usize) {
        let gcd = |mut a: usize, mut b: usize| {
            while b != 0 {
                (a, b) = (b, a % b);
            }
            a
        };
        self.fill = 0;
        self.output.clear();
        self.output.extend(std::iter::repeat_n([0.0; 2], FRAME - gcd(n, FRAME)));
    }

    /// After a silence: one silent frame through each instance, so the half window it still holds
    /// of the old sound is not played in front of the new one.
    fn flush(&mut self) {
        self.input = [[0.0; FRAME]; 2];
        self.frame(self.held, self.split);
    }

    fn frame(&mut self, strength: f32, stereo: bool) {
        let [l, r] = &self.input;
        let differ = stereo && l != r;
        if differ && !self.split {
            // The sides part: the second instance catches up on what both had until now, then each runs on its own.
            let mut discard = [0f32; FRAME];
            for i in 0..HISTORY {
                self.right.process(&self.history[(self.next + i) % HISTORY], &mut discard, strength);
            }
            self.split = true;
        }
        self.agreeing = if differ { 0 } else { self.agreeing + 1 };
        if self.split && self.agreeing >= MERGE_AFTER {
            self.split = false;
        }
        let [cl, cr] = &mut self.clean;
        let mut voice = self.left.process(l, cl, strength);
        if self.split {
            voice = voice.max(self.right.process(r, cr, strength));
        } else {
            cr.copy_from_slice(cl);
        }
        self.gate.process_pair(cl, cr, voice, strength);
        self.history[self.next] = *l;
        self.next = (self.next + 1) % HISTORY;
        self.output.extend(cl.iter().zip(cr.iter()).map(|(&a, &b)| [a, b]));
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_gate_leaves_voice_alone_and_closes_in_pauses() {
        let mut gate = Gate::new();
        let mut frame = [1f32; FRAME];
        gate.process(&mut frame, 0.9, 1.0);
        assert!(frame.iter().all(|&x| x == 1.0), "voice passes untouched");
        for _ in 1..Gate::HOLD {
            frame = [1.0; FRAME];
            gate.process(&mut frame, 0.1, 1.0);
        }
        assert_eq!(frame[FRAME - 1], 1.0, "open through the hold: the gaps between words");
        for _ in 0..20 {
            frame = [1.0; FRAME];
            gate.process(&mut frame, 0.1, 1.0);
        }
        assert!((frame[FRAME - 1] - 10f32.powf(-15.0 / 20.0)).abs() < 1e-4, "down 15 dB in a pause");
        let mut off = Gate::new();
        for _ in 0..100 {
            frame = [1.0; FRAME];
            off.process(&mut frame, 0.0, 0.0);
        }
        assert_eq!(frame[0], 1.0, "strength 0 gates nothing");
    }

    #[test]
    fn the_pair_gate_is_the_mono_gate_on_both_sides() {
        let (mut mono, mut pair) = (Gate::new(), Gate::new());
        for (i, voice) in [0.9, 0.1, 0.1, 0.0, 0.7].into_iter().cycle().take(60).enumerate() {
            let mut m = [0.5f32; FRAME];
            let (mut l, mut r) = ([0.5f32; FRAME], [-0.25f32; FRAME]);
            mono.process(&mut m, voice, 0.8);
            pair.process_pair(&mut l, &mut r, voice, 0.8);
            assert_eq!(l, m, "frame {i}");
            assert!(r.iter().zip(&m).all(|(r, m)| *r == m * -0.5), "frame {i}: the right side gets the same gain");
        }
    }

    /// RNNoise's output lags its input by a fixed number of samples. The strength mix adds the dry
    /// voice back in, delayed by exactly that, or it would comb-filter against the cleaned one.
    #[test]
    fn rnnoise_delay() {
        let mut denoiser = DenoiseState::new();
        let n = FRAME * 60;
        // A voiced sound: 210 Hz and its harmonics, on for 100 ms, off for 100 ms.
        let input: Vec<f32> = (0..n)
            .map(|i| {
                let t = i as f32 / RATE as f32;
                let on = (i / (FRAME * 10)) % 2 == 1;
                if !on { return 0.0; }
                (1..6).map(|h| (2.0 * std::f32::consts::PI * 210.0 * h as f32 * t).sin() / h as f32).sum::<f32>() * 8000.0
            })
            .collect();
        let mut output = vec![0f32; n];
        for (i, frame) in input.chunks_exact(FRAME).enumerate() {
            denoiser.process_frame(&mut output[i * FRAME..(i + 1) * FRAME], frame);
        }
        // Best lag by cross-correlation over the second half, once the network has settled.
        let from = n / 2;
        let best = (0..2 * FRAME)
            .map(|lag| (lag, (from..n).map(|i| output[i] * input[i - lag]).sum::<f32>()))
            .max_by(|a, b| a.1.total_cmp(&b.1))
            .unwrap();
        // The band gains and the pitch filter pull the peak a couple of samples off the structural delay.
        println!("rnnoise delay: {} samples (correlation {:.3e})", best.0, best.1);
        assert!((best.0 as i64 - RNNOISE_DELAY as i64).abs() <= 4, "lag {} is not near {RNNOISE_DELAY}", best.0);
    }

    /// Deterministic white noise, -1..1 times `amp`.
    fn noise(seed: &mut u64, amp: f32) -> f32 {
        *seed ^= *seed << 13;
        *seed ^= *seed >> 7;
        *seed ^= *seed << 17;
        (*seed as f32 / u64::MAX as f32 - 0.5) * 2.0 * amp
    }

    /// 210 Hz and its harmonics: what RNNoise takes for a voice.
    fn voice(i: usize, hz: f32) -> f32 {
        let t = i as f32 / RATE as f32;
        (1..6).map(|h| (2.0 * std::f32::consts::PI * hz * h as f32 * t).sin() / h as f32).sum::<f32>() * 0.2
    }

    /// Runs `input` (interleaved, `ch` channels) through in packets of `sizes` (cycled), with the
    /// strength each packet gets from `strength(packet index)`.
    fn run(d: &mut ChannelDenoise, input: &[f32], ch: usize, sizes: &[usize], strength: impl Fn(usize) -> f32) -> Vec<f32> {
        let mut out = Vec::with_capacity(input.len());
        let (mut at, mut i) = (0, 0);
        while at < input.len() {
            let n = (sizes[i % sizes.len()] * ch).min(input.len() - at);
            let mut packet = input[at..at + n].to_vec();
            d.process(&mut packet, ch, strength(i), false);
            assert_eq!(packet.len(), n);
            out.extend(packet);
            (at, i) = (at + n, i + 1);
        }
        out
    }

    #[test]
    fn at_zero_the_sound_is_untouched_and_not_delayed() {
        let mut seed = 1;
        let input: Vec<f32> = (0..FRAME * 40 * 2).map(|_| noise(&mut seed, 0.5)).collect();
        let mut d = ChannelDenoise::default();
        let out = run(&mut d, &input, 2, &[480, 441, 7, 1000], |_| 0.0);
        assert!(out.iter().zip(&input).all(|(a, b)| a.to_bits() == b.to_bits()), "bit for bit");
        // On, then off again: once the fade is over it is the input again, bit for bit and without the delay.
        let out = run(&mut d, &input, 2, &[480], |p| if (5..25).contains(&p) { 1.0 } else { 0.0 });
        let back = 2 * FRAME * 27;
        assert!(!d.active);
        assert!(out[back..].iter().zip(&input[back..]).all(|(a, b)| a.to_bits() == b.to_bits()), "off again: bit for bit");
        assert!(out[..back].iter().zip(&input[..back]).any(|(a, b)| a != b), "and it was on in between");
    }

    #[test]
    fn identical_sides_come_out_identical() {
        let mut seed = 2;
        let input: Vec<f32> = (0..FRAME * 60).flat_map(|i| {
            let x = voice(i, 210.0) * ((i / 9600) % 2) as f32 + noise(&mut seed, 0.02);
            [x, x]
        }).collect();
        let mut d = ChannelDenoise::default();
        let out = run(&mut d, &input, 2, &[480], |_| 1.0);
        assert!(out.chunks_exact(2).all(|f| f[0].to_bits() == f[1].to_bits()));
        assert!(!d.split, "one pass for both");
        assert!(out.iter().zip(&input).any(|(a, b)| a != b), "and it did something");
    }

    #[test]
    fn different_sides_stay_apart() {
        let mut seed = 3;
        // Agreeing for a while (a call), then a voice on the left only: the right must not get any of it.
        let agree = FRAME * 30;
        let input: Vec<f32> = (0..FRAME * 80).flat_map(|i| {
            let n = noise(&mut seed, 0.01);
            if i < agree { [n, n] } else { [voice(i, 210.0) + n, n] }
        }).collect();
        // Six channels, the back four copies of the right side as the channel's mixing makes them.
        let input6: Vec<f32> = input.chunks_exact(2).flat_map(|f| [f[0], f[1], f[1], f[1], f[1], f[1]]).collect();
        let mut d = ChannelDenoise::default();
        let out6 = run(&mut d, &input6, 6, &[480], |_| 1.0);
        assert!(d.split, "two instances");
        let rms = |s: &mut dyn Iterator<Item = f32>| {
            let v: Vec<f32> = s.collect();
            (v.iter().map(|x| x * x).sum::<f32>() / v.len() as f32).sqrt()
        };
        let tail = 6 * (agree + 20 * FRAME);
        let left = rms(&mut out6[tail..].chunks_exact(6).map(|f| f[0]));
        let right = rms(&mut out6[tail..].chunks_exact(6).map(|f| f[1]));
        println!("left {left:.4}, right {right:.4}");
        assert!(left > 0.05, "the voice is on the left: {left}");
        assert!(right < 0.01, "and not on the right: {right}");
        assert!(out6.chunks_exact(6).all(|f| f[2..].iter().all(|x| x.to_bits() == f[1].to_bits())), "the back channels follow the right side");
    }

    /// Packets that are not 480 samples still come out the size they went in, at a delay that does not move.
    #[test]
    fn any_packet_size_gives_the_same_count_and_a_steady_delay() {
        let strength = 1e-4; // RNNoise barely mixed in: the output is the input, delayed
        for sizes in [&[480][..], &[960], &[441], &[512], &[100], &[300, 700, 480, 129]] {
            let mut seed = 4;
            let input: Vec<f32> = (0..FRAME * 60).map(|_| noise(&mut seed, 0.3)).collect();
            let mut d = ChannelDenoise::default();
            let out = run(&mut d, &input, 1, sizes, |_| strength);
            assert_eq!(out.len(), input.len());
            let start = (HISTORY + 5) * FRAME; // past the warm-up and the fade
            let lag_at = |from: usize| {
                (0..3 * FRAME)
                    .min_by(|&a, &b| {
                        let err = |lag: usize| (from..from + FRAME).map(|i| (out[i] - input[i - lag]).abs()).sum::<f32>();
                        err(a).total_cmp(&err(b))
                    })
                    .unwrap()
            };
            let (early, late) = (lag_at(start), lag_at(out.len() - FRAME));
            println!("{sizes:?}: delay {early} then {late}");
            assert_eq!(early, late, "{sizes:?}: the delay must not move");
            assert!(early >= FRAME && early < 2 * FRAME, "{sizes:?}: one frame, plus less than one for the packet size: {early}");
            if sizes[0] % FRAME == 0 && sizes.len() == 1 {
                assert_eq!(early, FRAME, "whole frames add nothing to RNNoise's own frame");
            }
            assert!(out[start..].iter().zip(&input[start - early..]).all(|(o, i)| (o - i).abs() < 2e-3), "{sizes:?}: the input, delayed");
        }
    }

    #[test]
    fn switching_on_and_off_does_not_jump() {
        let input: Vec<f32> = (0..FRAME * 90).flat_map(|i| {
            let x = voice(i, 210.0);
            [x, x]
        }).collect();
        let most_step = |s: &[f32]| s.chunks_exact(2).collect::<Vec<_>>().windows(2).map(|w| (w[1][0] - w[0][0]).abs()).fold(0f32, f32::max);
        let natural = most_step(&input);
        for sizes in [&[480][..], &[441]] {
            let mut d = ChannelDenoise::default();
            let out = run(&mut d, &input, 2, sizes, |p| if (10..60).contains(&p) { 1.0 } else { 0.0 });
            let step = most_step(&out);
            println!("{sizes:?}: largest step {step:.4}, the input's own {natural:.4}");
            assert!(step < 2.5 * natural, "{sizes:?}: a jump of {step} where the sound itself moves by {natural} at most");
            assert!(!d.active, "off again by the end");
        }
    }

    #[test]
    fn a_strength_change_does_not_open_the_sound_again() {
        let mut seed = 5;
        let input: Vec<f32> = (0..FRAME * 260).flat_map(|_| {
            let x = noise(&mut seed, 0.05);
            [x, x]
        }).collect();
        let mut d = ChannelDenoise::default();
        let change = 150;
        let out = run(&mut d, &input, 2, &[480], |p| if p < change { 1.0 } else { 0.6 });
        let rms = |frame: usize| {
            let s = &out[frame * 2 * FRAME..(frame + 1) * 2 * FRAME];
            (s.iter().map(|x| x * x).sum::<f32>() / s.len() as f32).sqrt()
        };
        let input_rms = 0.05 / 3f32.sqrt();
        let (before, right_after, settled) = (rms(change - 1), (change..change + 5).map(rms).fold(0f32, f32::max), (200..260).map(rms).fold(0f32, f32::max));
        println!("noise {input_rms:.4}: {before:.5} at 100 %, {right_after:.5} just after the change to 60 %, {settled:.5} at most once settled");
        assert!(before < input_rms / 10.0, "the noise was gated");
        assert!(right_after <= settled * 1.2, "no burst after the change: {right_after} against {settled} at most once settled");
        assert!(right_after < input_rms / 3.0, "the gate did not open again");
    }
}
