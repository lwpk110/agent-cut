//! Integer tick time (Concat plan P1-2, step 1: the type only).
//!
//! Durations and timestamps in a timeline are currently `f64` seconds,
//! which accumulates binary-float noise: eight `0.1`s summed as `f64`
//! give `0.7999999999999999`, and an `f32` `0.8` widened to `f64`
//! prints as `0.800000011920929` (the P0-1 bug the frontend worked
//! around with `toFixed(1)`). `Tick` stores time as an integer count
//! of ticks so addition, subtraction and scaling by a factor round to
//! the nearest tick instead of drifting.
//!
//! One tick is 0.1 microseconds: [`TICKS_PER_SECOND`] is 10_000_000,
//! which covers any realistic edit (about ±29,247 years) in an `i64`
//! and keeps every decimal second with up to 7 fractional digits
//! exactly representable. timeline.json keeps decimal seconds on the
//! outside; the switch of `Clip` / `Transition` / `Subtitle` fields
//! to `Tick` (with a `float_roundtrip` on read/write) is step 2 —
//! this step only lands the type, its conversions and its tests, so
//! the migration can lean on it without changing any behaviour yet.
//!
//! All code here is original; only the idea (integer time) is borrowed
//! from the Concat research, per `CONCAT-PLAN.md`.

use serde::{Deserialize, Serialize};
use std::fmt;
use std::ops::{Add, AddAssign, Sub, SubAssign};

/// Ticks per second: 10_000_000 (0.1 µs resolution).
pub const TICKS_PER_SECOND: i64 = 10_000_000;

/// A point or length of time, stored as an integer number of ticks.
///
/// Signed: offsets may be negative, but durations validated by
/// `Timeline::validate` must stay positive — that rule does not move
/// here, this type only guarantees the arithmetic is exact.
#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Hash, Serialize, Deserialize)]
pub struct Tick(pub i64);

impl Tick {
    /// Zero ticks.
    pub const ZERO: Tick = Tick(0);

    /// One second, exactly.
    pub const SECOND: Tick = Tick(TICKS_PER_SECOND);

    /// Convert seconds to ticks, rounding to the nearest tick.
    /// Panics on non-finite input or on values too large to fit;
    /// use [`Tick::try_from_seconds`] when the input is untrusted.
    pub fn from_seconds(secs: f64) -> Tick {
        Self::try_from_seconds(secs)
            .expect("Tick::from_seconds: seconds must be finite and fit in i64 ticks")
    }

    /// Convert seconds to ticks, rounding to the nearest tick.
    /// Returns `None` for NaN, infinite, or out-of-range input.
    pub fn try_from_seconds(secs: f64) -> Option<Tick> {
        if !secs.is_finite() {
            return None;
        }
        let ticks = (secs * TICKS_PER_SECOND as f64).round();
        if ticks < i64::MIN as f64 || ticks > i64::MAX as f64 {
            return None;
        }
        Some(Tick(ticks as i64))
    }

    /// Convert back to seconds as `f64`. Exact for any value that
    /// came from a decimal with at most 7 fractional digits
    /// (the nearest `f64` to that decimal).
    pub fn to_seconds(self) -> f64 {
        self.0 as f64 / TICKS_PER_SECOND as f64
    }

    /// Convert to whole milliseconds, truncating toward zero
    /// (10_000 ticks per millisecond). Used for ffmpeg filters
    /// that take integer milliseconds, e.g. `adelay`.
    pub fn to_millis(self) -> i64 {
        self.0 / 10_000
    }

    /// Scale by a factor (e.g. batch scale ×0.5), rounding to the
    /// nearest tick instead of accumulating float error.
    pub fn scale(self, factor: f64) -> Tick {
        Self::from_seconds(self.to_seconds() * factor)
    }

    /// True when this tick count is zero.
    pub fn is_zero(self) -> bool {
        self.0 == 0
    }

    /// True when this tick count is positive.
    pub fn is_positive(self) -> bool {
        self.0 > 0
    }

    /// Saturating addition (clamps at `i64::MAX` / `i64::MIN`).
    pub fn saturating_add(self, other: Tick) -> Tick {
        Tick(self.0.saturating_add(other.0))
    }

    /// Saturating subtraction (clamps at `i64::MAX` / `i64::MIN`).
    pub fn saturating_sub(self, other: Tick) -> Tick {
        Tick(self.0.saturating_sub(other.0))
    }

    /// Exact half, truncating toward zero on odd tick counts
    /// (used by split: two halves of an odd tick count lose
    /// one tick, 0.1 µs — invisible, and validation still holds).
    pub fn half(self) -> Tick {
        Tick(self.0 / 2)
    }
}

impl Default for Tick {
    fn default() -> Self {
        Tick::ZERO
    }
}

impl std::iter::Sum for Tick {
    fn sum<I: Iterator<Item = Self>>(iter: I) -> Self {
        iter.fold(Tick::ZERO, |acc, t| acc + t)
    }
}

/// Serde adapter: a `Tick` field reads and writes as decimal
/// seconds (`f64`) in timeline.json, so old files load unchanged
/// and the wire format never sees raw tick counts. A non-finite
/// or out-of-range number is a parse error, not a silent clamp.
pub mod tick_seconds {
    use super::Tick;
    use serde::{Deserialize, Deserializer, Serialize, Serializer};

    pub fn is_zero(tick: &Tick) -> bool {
        tick.is_zero()
    }

    pub fn serialize<S: Serializer>(tick: &Tick, serializer: S) -> Result<S::Ok, S::Error> {
        tick.to_seconds().serialize(serializer)
    }

    pub fn deserialize<'de, D: Deserializer<'de>>(deserializer: D) -> Result<Tick, D::Error> {
        let secs = f64::deserialize(deserializer)?;
        Tick::try_from_seconds(secs).ok_or_else(|| {
            serde::de::Error::custom(format!("时间秒数必须有限且在可表示范围内，得到 {secs}"))
        })
    }
}

/// Same as [`tick_seconds`], for `Option<Tick>` fields
/// (e.g. `Command::SetSubtitle`'s partial `start` / `end`).
pub mod tick_seconds_opt {
    use super::Tick;
    use serde::{Deserialize, Deserializer, Serializer};

    pub fn serialize<S: Serializer>(
        value: &Option<Tick>,
        serializer: S,
    ) -> Result<S::Ok, S::Error> {
        match value {
            Some(tick) => serializer.serialize_some(&tick.to_seconds()),
            None => serializer.serialize_none(),
        }
    }

    pub fn deserialize<'de, D: Deserializer<'de>>(
        deserializer: D,
    ) -> Result<Option<Tick>, D::Error> {
        let secs: Option<f64> = Option::deserialize(deserializer)?;
        match secs {
            Some(secs) => Tick::try_from_seconds(secs).map(Some).ok_or_else(|| {
                serde::de::Error::custom(format!("时间秒数必须有限且在可表示范围内，得到 {secs}"))
            }),
            None => Ok(None),
        }
    }
}

/// Same as [`tick_seconds`], but missing or `null` deserializes as
/// [`Tick::ZERO`] (used by optional offset fields like `Clip::in_point`).
pub mod tick_seconds_default_zero {
    use super::Tick;
    use serde::{Deserialize, Deserializer, Serialize, Serializer};

    pub fn is_zero(tick: &Tick) -> bool {
        tick.is_zero()
    }

    pub fn serialize<S: Serializer>(tick: &Tick, serializer: S) -> Result<S::Ok, S::Error> {
        tick.to_seconds().serialize(serializer)
    }

    pub fn deserialize<'de, D: Deserializer<'de>>(deserializer: D) -> Result<Tick, D::Error> {
        let secs: Option<f64> = Option::deserialize(deserializer)?;
        match secs {
            Some(secs) => Tick::try_from_seconds(secs).ok_or_else(|| {
                serde::de::Error::custom(format!("时间秒数必须有限且在可表示范围内，得到 {secs}"))
            }),
            None => Ok(Tick::ZERO),
        }
    }
}

impl Add for Tick {
    type Output = Tick;
    fn add(self, other: Tick) -> Tick {
        Tick(self.0 + other.0)
    }
}

impl AddAssign for Tick {
    fn add_assign(&mut self, other: Tick) {
        self.0 += other.0;
    }
}

impl Sub for Tick {
    type Output = Tick;
    fn sub(self, other: Tick) -> Tick {
        Tick(self.0 - other.0)
    }
}

impl SubAssign for Tick {
    fn sub_assign(&mut self, other: Tick) {
        self.0 -= other.0;
    }
}

impl fmt::Display for Tick {
    /// Exact decimal seconds, e.g. `10.5s`, `0.8s`, `0s`, `-1.5s`.
    /// No float formatting is involved, so the output can never
    /// carry float noise like `0.800000011920929`.
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        let sign = if self.0 < 0 { "-" } else { "" };
        let abs = self.0.unsigned_abs();
        let whole = abs / TICKS_PER_SECOND as u64;
        let frac = abs % TICKS_PER_SECOND as u64;
        if frac == 0 {
            write!(f, "{sign}{whole}s")
        } else {
            let digits = format!("{frac:07}");
            write!(f, "{sign}{whole}.{}s", digits.trim_end_matches('0'))
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn ten_point_five_roundtrips_exactly() {
        let t = Tick::from_seconds(10.5);
        assert_eq!(t, Tick(105_000_000));
        assert_eq!(t.to_seconds(), 10.5);
        assert_eq!(t.to_string(), "10.5s");
    }

    #[test]
    fn common_decimals_are_exact() {
        for (secs, ticks) in [
            (0.1, 1_000_000),
            (0.3, 3_000_000),
            (0.8, 8_000_000),
            (2.25, 22_500_000),
            (3.0, 30_000_000),
        ] {
            let t = Tick::from_seconds(secs);
            assert_eq!(t, Tick(ticks), "{secs}s should be {ticks} ticks");
            assert_eq!(t.to_seconds(), secs, "{secs}s should roundtrip");
        }
    }

    #[test]
    fn summing_tenths_is_exact_where_f64_drifts() {
        // The f64 version of this sum is the bug class Tick exists to kill.
        let f64_sum: f64 = [0.1; 8].iter().sum();
        assert_ne!(f64_sum, 0.8, "f64 0.1 summed 8 times is not 0.8");
        let tick_sum = [Tick::from_seconds(0.1); 8].into_iter().sum::<Tick>();
        assert_eq!(tick_sum, Tick::from_seconds(0.8));
        assert_eq!(tick_sum.to_seconds(), 0.8);
    }

    #[test]
    fn scale_half_is_exact_and_displays_clean() {
        // P0-1's float-noise case: 0.8 widened from f32 prints
        // 0.800000011920929; the same value in ticks prints 0.8s.
        assert_eq!(format!("{}", 0.8f32 as f64), "0.800000011920929");
        let scaled = Tick::from_seconds(1.6).scale(0.5);
        assert_eq!(scaled, Tick::from_seconds(0.8));
        assert_eq!(scaled.to_string(), "0.8s");
    }

    #[test]
    fn scale_rounds_to_nearest_tick() {
        assert_eq!(Tick::from_seconds(1.0).scale(1.0 / 3.0), Tick(3_333_333));
        assert_eq!(Tick::from_seconds(1.0).scale(2.0 / 3.0), Tick(6_666_667));
    }

    #[test]
    fn display_trims_trailing_zeros() {
        assert_eq!(Tick::ZERO.to_string(), "0s");
        assert_eq!(Tick::from_seconds(-1.5).to_string(), "-1.5s");
        assert_eq!(Tick(3_333_333).to_string(), "0.3333333s");
        assert_eq!(Tick::from_seconds(60.0).to_string(), "60s");
    }

    #[test]
    fn non_finite_seconds_are_rejected() {
        assert_eq!(Tick::try_from_seconds(f64::NAN), None);
        assert_eq!(Tick::try_from_seconds(f64::INFINITY), None);
        assert_eq!(Tick::try_from_seconds(f64::NEG_INFINITY), None);
    }

    #[test]
    #[should_panic(expected = "finite")]
    fn from_seconds_panics_on_nan() {
        let _ = Tick::from_seconds(f64::NAN);
    }

    #[test]
    fn arithmetic_and_ordering() {
        let a = Tick::from_seconds(5.0);
        let b = Tick::from_seconds(3.0);
        assert_eq!(a + b, Tick::from_seconds(8.0));
        assert_eq!(a - b, Tick::from_seconds(2.0));
        assert!(a > b);
        assert!(Tick::ZERO.is_zero());
        assert!(!Tick::ZERO.is_positive());
        assert!(b.is_positive());
        assert_eq!(Tick(i64::MAX).saturating_add(Tick::SECOND), Tick(i64::MAX));
        assert_eq!(Tick(i64::MIN).saturating_sub(Tick::SECOND), Tick(i64::MIN));
    }

    #[test]
    fn serde_roundtrip_is_plain_integer_ticks() {
        let t = Tick::from_seconds(0.8);
        assert_eq!(serde_json::to_string(&t).unwrap(), "8000000");
        assert_eq!(serde_json::from_str::<Tick>("8000000").unwrap(), t);
    }

    #[test]
    fn to_millis_truncates_toward_zero() {
        assert_eq!(Tick::from_seconds(1.0).to_millis(), 1000);
        assert_eq!(Tick::from_seconds(0.5).to_millis(), 500);
        assert_eq!(Tick::from_seconds(0.0015).to_millis(), 1);
        assert_eq!(Tick::ZERO.to_millis(), 0);
        assert_eq!(Tick::from_seconds(-1.5).to_millis(), -1500);
    }

    #[test]
    fn half_truncates_odd_ticks() {
        assert_eq!(Tick::from_seconds(3.0).half(), Tick::from_seconds(1.5));
        assert_eq!(Tick(3).half(), Tick(1));
    }

    #[test]
    fn tick_seconds_adapter_roundtrips_decimals() {
        // The adapter is what timeline.json fields use: decimal
        // seconds on the wire, exact ticks inside.
        #[derive(Serialize, Deserialize, PartialEq, Debug)]
        struct Holder {
            #[serde(with = "super::tick_seconds")]
            t: Tick,
        }
        let h = Holder {
            t: Tick::from_seconds(0.8),
        };
        assert_eq!(serde_json::to_string(&h).unwrap(), r#"{"t":0.8}"#);
        assert_eq!(
            serde_json::from_str::<Holder>(r#"{"t":3}"#).unwrap(),
            Holder {
                t: Tick::from_seconds(3.0)
            }
        );
        // Non-finite input is a parse error, not a silent value.
        assert!(serde_json::from_str::<Holder>(r#"{"t":1e400}"#).is_err());
    }

    #[test]
    fn tick_seconds_opt_adapter_handles_missing_fields() {
        #[derive(Serialize, Deserialize, PartialEq, Debug)]
        struct Holder {
            #[serde(default, with = "super::tick_seconds_opt")]
            start: Option<Tick>,
        }
        assert_eq!(
            serde_json::from_str::<Holder>(r#"{"start": 1.5}"#).unwrap(),
            Holder {
                start: Some(Tick::from_seconds(1.5))
            }
        );
        assert_eq!(
            serde_json::from_str::<Holder>(r#"{}"#).unwrap(),
            Holder { start: None }
        );
        assert_eq!(
            serde_json::to_string(&Holder { start: None }).unwrap(),
            r#"{"start":null}"#
        );
    }

    #[test]
    fn tick_seconds_default_zero_handles_missing_null_and_value() {
        #[derive(Serialize, Deserialize, PartialEq, Debug)]
        struct Holder {
            #[serde(
                default,
                with = "super::tick_seconds_default_zero",
                skip_serializing_if = "super::tick_seconds_default_zero::is_zero"
            )]
            in_point: Tick,
        }
        assert_eq!(
            serde_json::from_str::<Holder>(r#"{}"#).unwrap(),
            Holder {
                in_point: Tick::ZERO
            }
        );
        assert_eq!(
            serde_json::from_str::<Holder>(r#"{"in_point": null}"#).unwrap(),
            Holder {
                in_point: Tick::ZERO
            }
        );
        assert_eq!(
            serde_json::from_str::<Holder>(r#"{"in_point": 2.5}"#).unwrap(),
            Holder {
                in_point: Tick::from_seconds(2.5)
            }
        );
        assert_eq!(
            serde_json::to_string(&Holder {
                in_point: Tick::ZERO
            })
            .unwrap(),
            r#"{}"#
        );
        assert_eq!(
            serde_json::to_string(&Holder {
                in_point: Tick::from_seconds(2.5)
            })
            .unwrap(),
            r#"{"in_point":2.5}"#
        );
    }
}
