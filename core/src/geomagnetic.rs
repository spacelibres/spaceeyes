//! Frozen internal field in Earth-fixed SI coordinates. No L1 particle inference.
use crate::runtime::{CoreStore, DisplaySettings, display_rotation};
use bevy::{math::DVec3, prelude::*};
use spaceenv::magnetic::{MagneticModel, TraceConfig, TraceDirection, trace_field_line};

const RE: f64 = 6371200.;
const QM: f64 = 1.602176634e-19 / 1.67262192595e-27;
const DT: f64 = 0.00025;
const SEED: DVec3 = DVec3::new(2. * RE, 0., 0.);

struct Proton {
    x: DVec3,
    v: DVec3,
}
impl Proton {
    fn launch(b: DVec3, kev: f64, pitch: f64) -> Self {
        let axis = b.normalize();
        let (s, c) = pitch.to_radians().sin_cos();
        Self {
            x: SEED,
            v: (axis * c + axis.any_orthonormal_vector() * s) * (2000. * kev * QM).sqrt(),
        }
    }
    // Centered drift / Boris rotation / drift. Magnetic forces do no work.
    fn step(&mut self, field: impl FnOnce(DVec3) -> Option<DVec3>) -> Option<()> {
        let mid = self.x + self.v * (DT / 2.);
        let t = field(mid)? * (QM * DT / 2.);
        let prime = self.v + self.v.cross(t);
        self.v += prime.cross(t * (2. / (1. + t.length_squared())));
        self.x = mid + self.v * (DT / 2.);
        Some(())
    }
}

pub(crate) struct Layer {
    model: MagneticModel,
    month: Option<(i32, u8)>,
    lines: bool,
    paths: Vec<Vec<Vec3>>,
    launch: Option<(f64, f64)>,
    particle: Option<Proton>,
    trail: Vec<Vec3>,
}
fn display(x: DVec3) -> Vec3 {
    Vec3::new(x.x as f32, x.z as f32, -x.y as f32)
}
impl Layer {
    pub fn new(text: &str) -> Result<Self, String> {
        let model = MagneticModel::parse(text).map_err(|_| "Invalid IGRF coefficients")?;
        Ok(Self {
            model,
            month: None,
            lines: false,
            paths: vec![],
            launch: None,
            particle: None,
            trail: vec![],
        })
    }
    pub fn configure(
        &mut self,
        lines: bool,
        proton: bool,
        energy: f64,
        pitch: f64,
    ) -> Result<(), String> {
        if !(10.0..=1000.).contains(&energy) || !(0.0..=180.).contains(&pitch) {
            return Err("Invalid proton parameters".into());
        }
        self.lines = lines;
        let launch = proton.then_some((energy, pitch));
        if launch != self.launch {
            self.launch = launch;
            self.trail.clear();
            self.particle = None;
        }
        Ok(())
    }
    fn advance(&mut self, year: f64) -> Option<()> {
        let model = &self.model;
        let field = |p: DVec3| {
            model
                .internal_field_ecef(year, p.to_array())
                .ok()
                .map(DVec3::from_array)
        };
        // Amortize tracing across frames, including after a timeline jump.
        let i = self.paths.len();
        if self.lines && i < 32 {
            let (s, c) = (std::f64::consts::TAU * (i / 2 % 8) as f64 / 8.).sin_cos();
            let r = if i < 16 { 2. * RE } else { 1.45 * RE };
            let direction = if i.is_multiple_of(2) {
                TraceDirection::Along
            } else {
                TraceDirection::Against
            };
            let config = TraceConfig {
                inner_radius_m: 6478137.,
                outer_radius_m: 4. * RE,
                initial_step_m: 200000.,
                min_step_m: 1.,
                max_step_m: 500000.,
                absolute_tolerance_m: 100.,
                max_arc_length_m: 6e7,
                max_steps: 160,
            };
            let line = trace_field_line([r * c, r * s, 0.], direction, config, |p| {
                model.internal_field_ecef(year, p)
            })
            .ok()?;
            self.paths.push(
                line.samples
                    .iter()
                    .map(|p| display(DVec3::from_array(p.position_m)))
                    .collect(),
            );
        }
        if let Some((energy, pitch)) = self.launch {
            if self.particle.is_none() {
                self.particle = Some(Proton::launch(field(SEED)?, energy, pitch));
                self.trail.push(display(SEED));
            }
            let particle = self.particle.as_mut()?;
            for _ in 0..32 {
                if self.trail.len() >= 1001 {
                    break;
                }
                particle.step(field)?;
                self.trail.push(display(particle.x));
            }
        }
        Some(())
    }
}

pub(crate) fn draw(store: Res<CoreStore>, settings: Res<DisplaySettings>, mut lines: Gizmos) {
    let Ok(mut core) = store.0.lock() else { return };
    if core.geomagnetic.is_none() {
        return;
    }
    let epoch = core.clock().epoch();
    let Ok(earth) = core.object_state_at("earth", epoch) else {
        return;
    };
    let Some(q) = earth.orientation_wxyz else {
        return;
    };
    let center = display(
        (DVec3::from_array(earth.position_km) - settings.origin_km) * settings.units_per_km,
    );
    let rotation = display_rotation(Some(q));
    let project = |p: &Vec3| center + rotation * (*p * (settings.units_per_km * 0.001) as f32);
    let Some(layer) = core.geomagnetic.as_mut() else {
        return;
    };
    let (y, m, d, h, min, sec, ns) = hifitime::Epoch::from_tdb_seconds(epoch).to_gregorian_utc();
    if !(1900..2030).contains(&y) && (y, m, d, h, min, sec, ns) != (2030, 1, 1, 0, 0, 0, 0) {
        return;
    }
    if layer.month != Some((y, m)) {
        layer.month = Some((y, m));
        layer.paths.clear();
        layer.trail.clear();
        layer.particle = None;
    }
    if layer.advance(y as f64 + f64::from(m - 1) / 12.).is_none() {
        return;
    }
    if layer.lines {
        for path in &layer.paths {
            lines.linestrip(
                path.iter().map(project),
                Color::srgba(0.46, 0.94, 0.72, 0.54),
            );
        }
    }
    if let Some(last) = layer.trail.last() {
        let gold = Color::srgb(1., 0.68, 0.14);
        lines.linestrip(layer.trail.iter().map(project), gold);
        lines.sphere(project(last), (settings.units_per_km * 42.) as f32, gold);
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn positive_charge_rotates_clockwise_without_energy_drift() {
        let b = DVec3::Z * 4e-6;
        let mut p = Proton::launch(b, 100., 60.);
        let v = p.v;
        assert!((v.z / v.length() - 0.5).abs() < 1e-12);
        for _ in 0..1000 {
            p.step(|_| Some(b)).unwrap();
        }
        let angle = -2. * 1000. * (QM * b.z * DT / 2.).atan();
        assert!((p.v - bevy::math::DQuat::from_rotation_z(angle) * v).length() < 1e-6);
        assert!((p.v.length_squared() / (200000. * QM) - 1.).abs() < 1e-12);
    }
    #[test]
    fn registered_field_and_reconfiguration() {
        let text = std::fs::read_to_string(concat!(
            env!("CARGO_MANIFEST_DIR"),
            "/../web/public/IGRF14.COF"
        ))
        .unwrap();
        let mut l = Layer::new(&text).unwrap();
        l.configure(true, true, 1000., 45.).unwrap();
        for _ in 0..32 {
            l.advance(2026.).unwrap();
        }
        assert_eq!(l.paths.len(), 32);
        assert!(
            l.paths
                .iter()
                .all(|p| (p.last().unwrap().length() - 6478137.).abs() < 110.)
        );
        assert_eq!(l.trail.len(), 1001);
        assert!((l.particle.as_ref().unwrap().v.length_squared() / (2e6 * QM) - 1.).abs() < 1e-12);
        l.configure(true, true, 10., 0.).unwrap();
        assert!(l.trail.is_empty());
        assert!(l.configure(true, true, 10., 181.).is_err());
        assert!(l.advance(2031.).is_none());
    }
}
