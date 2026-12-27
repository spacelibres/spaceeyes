//! Offline experimental cases. Clock controls elapsed time, not observation UTC.
use crate::runtime::{CoreStore, DisplaySettings};
use bevy::{math::DVec3, prelude::*};
const CELLS: usize = 4096;
const FRAMES: usize = 31;
pub(crate) struct Replay {
    earth: bool,
    start: f64,
    data: Vec<[f32; 6]>,
}
impl Replay {
    pub fn parse(body: &str, bytes: &[u8], start: f64) -> Result<Self, String> {
        if !matches!(body, "earth" | "mars") || bytes.len() != CELLS * FRAMES * 24 {
            return Err("MHD case".into());
        }
        let mut data = Vec::with_capacity(CELLS * FRAMES);
        for block in bytes.chunks_exact(24) {
            let v: [f32; 6] = std::array::from_fn(|i| {
                f32::from_le_bytes(block[i * 4..i * 4 + 4].try_into().unwrap())
            });
            if v.iter().any(|x| !x.is_finite()) {
                return Err("MHD samples".into());
            }
            data.push(v);
        }
        Ok(Self {
            earth: body == "earth",
            start,
            data,
        })
    }
    fn frame(&self, t: f64) -> (usize, f32) {
        let u = ((t - self.start) / if self.earth { 120. } else { 4. }).rem_euclid(30.);
        (u.floor() as usize % (FRAMES - 1), u.fract() as f32)
    }
}
pub(crate) fn draw(store: Res<CoreStore>, settings: Res<DisplaySettings>, mut lines: Gizmos) {
    let Ok(core) = store.0.lock() else { return };
    let Some(r) = &core.mhd else { return };
    let t = core.clock().epoch();
    let (name, h, km) = if r.earth {
        ("earth", 1.5, 6371.2)
    } else {
        ("mars", 0.25, 3390.)
    };
    let (Ok(body), Ok(sun)) = (
        core.object_state_at(name, t),
        core.object_state_at("sun", t),
    ) else {
        return;
    };
    let center = DVec3::from_array(body.position_km);
    let x = (DVec3::from_array(sun.position_km) - center).normalize_or_zero();
    let (s, c) = 23.439291_f64.to_radians().sin_cos();
    let north = if r.earth {
        DVec3::new(0., -s, c)
    } else {
        {
            let (si, ci) = 1.85_f64.to_radians().sin_cos();
            let (so, co) = 49.558_f64.to_radians().sin_cos();
            bevy::math::DQuat::from_rotation_x(23.439291_f64.to_radians())
                * DVec3::new(so * si, -co * si, ci)
        }
    };
    let y = north.cross(x).normalize_or_zero();
    let z = x.cross(y);
    let display = |p: DVec3| DVec3::new(p.x, p.z, -p.y).as_vec3();
    let origin = display((center - settings.origin_km) * settings.units_per_km);
    let scale = (km * settings.units_per_km) as f32;
    let basis = Mat3::from_cols(display(x), display(y), display(z)) * scale;
    let (frame, f) = r.frame(t);
    for i in 0..CELLS {
        let p = Vec3::new(
            (i % 16 * 2) as f32 - 19.5,
            (i / 16 % 16 * 2) as f32 - 15.5,
            (i / 256 * 2) as f32 - 15.5,
        ) * h;
        let a = r.data[frame * CELLS + i];
        let b = r.data[(frame + 1) * CELLS + i];
        let v = Vec3::from_slice(&a).lerp(Vec3::from_slice(&b), f);
        if v == Vec3::ZERO {
            continue;
        }
        let d = (v * (h / 450.)).clamp_length_max(
            (p.length() - if r.earth { 5. } else { 1. })
                .max(0.)
                .min(h * 2.),
        );
        let q = origin + basis * p;
        lines.line_gradient(
            q,
            q + basis * d,
            Color::srgba(0.1, 0.5, 1., 0.),
            Color::srgba(0.18, 0.86, 1., 0.55),
        );
        if r.earth && p.x < -5. {
            let delta = a[5] + (b[5] - a[5]) * f - r.data[i][5];
            let color = if delta > 0. {
                Color::srgba(1., 0.6, 0.16, 0.85)
            } else {
                Color::srgba(0.77, 0.42, 1., 0.85)
            };
            lines.line(q, q + basis.z_axis * (delta * 0.3).clamp(-h, h), color);
        }
    }
}
#[test]
fn finite_cases_and_reverse_playback() {
    for name in ["earth", "mars"] {
        let bytes = std::fs::read(format!(
            "{}/../web/public/{name}.mhd",
            env!("CARGO_MANIFEST_DIR")
        ))
        .unwrap();
        let r = Replay::parse(name, &bytes, 0.).unwrap();
        assert_eq!(r.frame(-1.).0, 29);
        assert!(r.data.iter().any(|v| v[1].abs() > 10.));
        assert!(r.data.iter().any(|v| v[2].abs() > 10.));
        assert_ne!(r.data[0], r.data[30 * CELLS]);
        assert!(Replay::parse(name, &bytes[1..], 0.).is_err());
    }
}
