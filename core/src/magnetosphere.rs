use crate::runtime::{CoreStore, DisplaySettings};
use bevy::{math::DVec3, platform::time::Instant, prelude::*};
use spaceenv::magnetic::Shue1998;

const RE_KM: f64 = 6371.2;
const RINGS: usize = 12;

#[derive(serde::Deserialize)]
struct Observation {
    unix: f64,
    speed: f64,
    density: f64,
    bz: f64,
    gse: [f64; 3],
}

impl Observation {
    // Proton contribution only. cm^-3 × (km/s)^2 to nPa.
    fn pressure(&self) -> f64 {
        1.67262192595e-6 * self.density * self.speed.powi(2)
    }
}

pub(crate) struct Layer {
    obs: Observation,
    received: Instant,
    tdb: f64,
    age: f64,
    offset: f64,
    // Sunward axial and cylindrical coordinates in RE.
    rings: Option<[(f32, f32); RINGS + 1]>,
}

impl Layer {
    pub fn parse(json: &str, now: f64) -> Option<Self> {
        if json.len() > 512 {
            return None;
        }
        let obs: Observation = serde_json::from_str(json).ok()?;
        let age = now - obs.unix;
        let v = DVec3::from_array(obs.gse);
        if !(0.0..=900.).contains(&age)
            || now.abs() > 1e10
            || obs.density <= 0.
            || obs.density > 1000.
            || !(100.0..=3000.).contains(&obs.speed)
            || v.x >= 0.
            || (v.length() / obs.speed - 1.).abs() > 0.05
        {
            return None;
        }
        let rings = Shue1998::new(obs.pressure(), obs.bz)
            .ok()
            .and_then(|model| {
                let mut rings = [(0., 0.); RINGS + 1];
                for (i, ring) in rings.iter_mut().enumerate() {
                    let theta = std::f64::consts::FRAC_PI_2 * i as f64 / RINGS as f64;
                    let r = model.radius_re(theta).ok()?;
                    *ring = ((r * theta.cos()) as f32, (r * theta.sin()) as f32);
                }
                Some(rings)
            });
        Some(Self {
            obs,
            age,
            offset: 0.,
            rings,
            received: Instant::now(),
            tdb: hifitime::Epoch::from_unix_seconds(now).to_tdb_seconds(),
        })
    }
    fn distance(&self, epoch: f64) -> f64 {
        (self.offset + (epoch - self.tdb) * self.obs.speed / RE_KM).rem_euclid(14.)
    }
    pub fn resume(&mut self, old: &Self) {
        self.offset = old.distance(self.tdb);
    }
    fn live(&self, epoch: f64) -> bool {
        let elapsed = self.received.elapsed().as_secs_f64();
        self.age + elapsed <= 900. && (epoch - self.tdb - elapsed).abs() <= 60.
    }
    pub fn status(&self, epoch: f64) -> String {
        if !self.live(epoch) {
            return String::new();
        }
        let nose = self.rings.map_or_else(
            || {
                if self.obs.pressure() <= 0.5 || self.obs.pressure() >= 8. {
                    "Pₚ ∉ (0.5, 8) nPa · R₀ —".to_owned()
                } else {
                    "Bz ∉ (−15, 10) nT · R₀ —".to_owned()
                }
            },
            |r| format!("R₀ {:.2} Rₑ", r[0].0),
        );
        format!("Pₚ {:.3} nPa · {nose}", self.obs.pressure())
    }
}

pub(crate) fn draw(store: Res<CoreStore>, settings: Res<DisplaySettings>, mut lines: Gizmos) {
    let Ok(core) = store.0.lock() else { return };
    let epoch = core.clock().epoch();
    let Some(layer) = core.magnetosphere.as_ref().filter(|l| l.live(epoch)) else {
        return;
    };
    let Some(rings) = layer.rings else { return };
    let (Ok(earth), Ok(sun)) = (
        core.object_state_at("earth", epoch),
        core.object_state_at("sun", epoch),
    ) else {
        return;
    };
    let e = DVec3::from_array(earth.position_km);
    let Some(x) = (DVec3::from_array(sun.position_km) - e).try_normalize() else {
        return;
    };
    // GSE basis approximated with J2000 mean ecliptic north and current Earth-Sun line.
    let (s, c) = 23.439291_f64.to_radians().sin_cos();
    let Some(y) = DVec3::new(0., -s, c).cross(x).try_normalize() else {
        return;
    };
    let [vx, vy, vz] = layer.obs.gse;
    let display = |v: DVec3| DVec3::new(v.x, v.z, -v.y).as_vec3();
    let axis = display(-(x * vx + y * vy + x.cross(y) * vz).normalize());
    let center = display((e - settings.origin_km) * settings.units_per_km);
    let scale = (RE_KM * settings.units_per_km) as f32;
    let basis = axis.any_orthonormal_pair();
    let distance = layer.distance(epoch);
    drop(core);
    let cyan = |a| Color::srgba(0.22, 0.82, 1., a);
    for lane in 0..48 {
        let edge = |k: usize| {
            let (sin, cos) = (std::f32::consts::TAU * k as f32 / 48.).sin_cos();
            basis.0 * cos + basis.1 * sin
        };
        let radial = edge(lane);
        let mut prev = center + axis * rings[0].0 * scale;
        for (i, &(axial, radius)) in rings.iter().enumerate().skip(1) {
            let point = center + (axis * axial + radial * radius) * scale;
            if lane % 6 == 0 {
                lines.line(prev, point, cyan(0.26));
            }
            if i % 3 == 0 {
                lines.line(
                    point,
                    center + (axis * axial + edge(lane + 1) * radius) * scale,
                    cyan(0.22),
                );
            }
            prev = point;
            // Uniform upstream advection at measured bulk speed. Lane phase is
            // display sampling only. No propagation inside the boundary.
            let phase = ((lane * 37 + i * 113) % 577) as f64 / 577.;
            let d = (phase * 14. - distance).rem_euclid(14.) as f32;
            let head = point + axis * (d * scale);
            let alpha = 0.75 * d.min(1.) * (14. - d).min(1.);
            lines.line_gradient(head, head + axis * (0.65 * scale), cyan(alpha), cyan(0.));
        }
    }
}

#[test]
fn noaa_solar1_2026_12_21_0730_utc_matches_spaceenv_mcp() {
    let row =
        r#"{"unix":1797838200,"speed":372,"density":2.59,"bz":-0.73,"gse":[-370.8,10.5,28.3]}"#;
    let layer = Layer::parse(row, 1797838300.).unwrap();
    let rings = layer.rings.unwrap();
    assert!((rings[0].0 - 12.266629).abs() < 0.00001);
    assert!((rings[RINGS].1 - 18.310404).abs() < 0.00001);
    assert!(!layer.live(layer.tdb - 3600.));
    assert!(Layer::parse(row, 1797839200.).is_none());
    assert!(
        Layer::parse(&row.replace("2.59", "1.43"), 1797838300.)
            .unwrap()
            .rings
            .is_none()
    );
}
