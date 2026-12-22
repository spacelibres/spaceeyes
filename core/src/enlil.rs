//! NOAA ENLIL background runs. Earth-latitude slice, projected onto the ecliptic.
//! Longitude pi is Earth. Streaks are Eulerian glyphs, not particle orbits.
use crate::runtime::{CoreStore, DisplaySettings};
use bevy::{math::DVec3, prelude::*};
const T: usize = 169;
const R: usize = 32;
const A: usize = 90;
const START: usize = T + R + A;
const UNIX: f64 = 1797724800.;
pub(crate) struct Field(Vec<f32>, f64, u32);
impl Field {
    pub fn parse(bytes: &[u8]) -> Result<Self, String> {
        let size = 4 * (START + 2 * T * R * A);
        let (unix, run, bytes) = if bytes.len() == size + 12 {
            let unix = i64::from_le_bytes(bytes[..8].try_into().unwrap());
            let run = u32::from_le_bytes(bytes[8..12].try_into().unwrap());
            if !(1_300_000_000..4_000_000_000).contains(&unix) || unix % 86400 != 0 || run == 0 {
                return Err("ENLIL reference".into());
            }
            (unix as f64, run, &bytes[12..])
        } else {
            (UNIX, 58674, bytes)
        };
        if bytes.len() != size {
            return Err("ENLIL length".into());
        }
        let v: Vec<_> = bytes
            .chunks_exact(4)
            .map(|s| f32::from_le_bytes(s.try_into().unwrap()))
            .collect();
        if v.iter().any(|x| !x.is_finite())
            || v[START..].iter().any(|x| *x <= 0.)
            || [&v[..T], &v[T..T + R], &v[T + R..START]]
                .iter()
                .any(|s| s.windows(2).any(|p| p[0] >= p[1]))
        {
            return Err("ENLIL data".into());
        }
        Ok(Self(v, unix, run))
    }
    fn frame(&self, epoch: f64) -> Option<(usize, f32)> {
        let t = (hifitime::Epoch::from_tdb_seconds(epoch).to_unix_seconds() - self.1) as f32;
        if !(self.0[0]..=self.0[T - 1]).contains(&t) {
            return None;
        }
        let i = self.0[..T].partition_point(|&x| x <= t).min(T - 1) - 1;
        Some((i, (t - self.0[i]) / (self.0[i + 1] - self.0[i])))
    }
    fn sample(&self, (i, w): (usize, f32), a: usize, r: usize) -> (f32, f32) {
        let j = START + 2 * ((i * A + a) * R + r);
        let interp = |k: usize| self.0[k] + w * (self.0[k + 2 * A * R] - self.0[k]);
        (interp(j), interp(j + 1))
    }
    pub fn status(&self, epoch: f64) -> String {
        let date = |i: usize| {
            let (y, m, d, h, min, _, _) =
                hifitime::Epoch::from_unix_seconds(self.1 + self.0[i] as f64).to_gregorian_utc();
            format!("{y}-{m:02}-{d:02} {h:02}:{min:02}")
        };
        let label = format!("NOAA #{} · {} – {} UTC", self.2, date(0), date(T - 1));
        let Some(frame) = self.frame(epoch) else {
            return format!("{label} · —");
        };
        // 181 degrees, radial index 280. Label as grid, not in situ.
        let (speed, rho) = self.sample(frame, 45, 17);
        format!(
            "{label} · 181° · {:.3} AU · {speed:.1} km/s · {rho:.2e} kg/m³",
            self.0[T + 17] / 149_597_870.7_f64 as f32
        )
    }
}
pub(crate) fn draw(store: Res<CoreStore>, settings: Res<DisplaySettings>, mut lines: Gizmos) {
    let Ok(core) = store.0.lock() else { return };
    let Some(field) = &core.enlil else { return };
    let epoch = core.clock().epoch();
    let Some(frame) = field.frame(epoch) else {
        return;
    };
    let (Ok(sun), Ok(earth)) = (
        core.object_state_at("sun", epoch),
        core.object_state_at("earth", epoch),
    ) else {
        return;
    };
    let origin = DVec3::from_array(sun.position_km);
    let (s, c) = 23.439291_f64.to_radians().sin_cos();
    let normal = DVec3::new(0., -s, c);
    let Some(y) = normal
        .cross(origin - DVec3::from_array(earth.position_km))
        .try_normalize()
    else {
        return;
    };
    let x = y.cross(normal);
    let project = |p: DVec3| {
        let d = (p - settings.origin_km) * settings.units_per_km;
        Vec3::new(d.x as f32, d.z as f32, -d.y as f32)
    };
    for a in 0..A {
        let (sin, cos) = f64::from(field.0[T + R + a]).sin_cos();
        let dir = x * cos + y * sin;
        for r in 0..R {
            let (v, rho) = field.sample(frame, a, r);
            let radius = field.0[T + r];
            // Density normalized to 1 AU for contrast. Length encodes 1 hour at local speed.
            let density = (rho * 1e20 * (radius / 149_597_870.7_f64 as f32).powi(2)).sqrt();
            let tint = ((v - 245.) / 450.).clamp(0., 1.);
            let color = |alpha| Color::srgba(0.22 + 0.78 * tint, 0.78, 1. - 0.7 * tint, alpha);
            // Advect short glyphs with a fixed one-hour cycle; stagger for spatial continuity.
            let phase = (epoch / 3600. + ((a * 71 + r * 173) % 293) as f64 / 293.).rem_euclid(1.);
            let p = origin + dir * (f64::from(radius) + (phase - 0.5) * f64::from(v) * 3600.);
            let envelope = (phase.min(1. - phase) * 8.).min(1.) as f32;
            lines.line_gradient(
                project(p),
                project(p + dir * f64::from(v) * 3600.),
                color(0.),
                color(envelope * (density * 0.48).min(0.95)),
            );
        }
    }
}
#[test]
fn noaa_reference_and_time_bounds() {
    let bytes = std::fs::read(concat!(
        env!("CARGO_MANIFEST_DIR"),
        "/../web/resources/58674.enlil"
    ))
    .unwrap();
    let field = Field::parse(&bytes).unwrap();
    let epoch = |t| hifitime::Epoch::from_unix_seconds(UNIX + t).to_tdb_seconds();
    assert!(field.frame(epoch(-172800.)).is_none());
    assert!(field.frame(epoch(433000.)).is_none());
    let (v, rho) = field.sample(field.frame(epoch(172844.484375)).unwrap(), 45, 17);
    assert!((v - 654.798).abs() < 0.001 && (rho - 4.20636e-21).abs() < 1e-26);
    assert!(Field::parse(&bytes[1..]).is_err());
    let mut next = 1797811200_i64.to_le_bytes().to_vec();
    next.extend(58675_u32.to_le_bytes());
    next.extend(bytes);
    let newer = Field::parse(&next).unwrap();
    assert_eq!(newer.frame(epoch(86400.)), field.frame(epoch(0.)));
    assert!(newer.status(epoch(86400.)).contains("#58675"));
    next[0] = 1;
    assert!(Field::parse(&next).is_err());
}
