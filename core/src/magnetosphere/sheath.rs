//! Dayside axisymmetric flow paths in the upstream-aligned meridian (x, rho), R_E.
//! Soucek & Escoubet (2012), doi:10.5194/angeo-30-973-2012, Eqs 2–11,
//! adapted to the Jelinek and Shue boundaries. Not a measured velocity field.
use super::{Jelinek2012BowShock, Shue1998};
use bevy::math::{DVec2, Vec2};

pub(super) struct Path {
    pub ring: usize,
    // Time coordinate expressed as equivalent upstream distance (v_sw * t / R_E).
    points: Vec<(f32, Vec2)>,
}

impl Path {
    pub fn sample(&self, phase: f32) -> Option<Vec2> {
        let i = self.points.partition_point(|p| p.0 <= phase);
        let &(end, b) = self.points.get(i)?;
        let (start, a) = self.points[i.checked_sub(1)?];
        Some(a.lerp(b, (phase - start) / (end - start)))
    }
}

pub(super) fn paths(mp: Shue1998, bs: Jelinek2012BowShock) -> Vec<Path> {
    let nose = bs.nose_re();
    (1..super::RINGS)
        .filter_map(|ring| {
            let x = nose * (1. - (ring as f64 / super::RINGS as f64).powi(2));
            let rho = bs.cylindrical_radius_re(x).ok()?;
            trace(mp, nose, DVec2::new(x, rho), ring)
        })
        .collect()
}

fn trace(mp: Shue1998, nose: f64, entry: DVec2, ring: usize) -> Option<Path> {
    let b = (nose - entry.x) / entry.y.powi(2);
    let focus = nose - 0.25 / b;
    let q_mp = 2. * (mp.nose_re() - focus);
    if q_mp <= 0. || nose <= mp.nose_re() {
        return None;
    }
    // First integral of Eq. 3: rho² - q_mp (d - x + focus) is constant.
    // q = d + x - focus. Following increasing rho avoids numerical backtracing.
    let invariant = entry.y.powi(2) * (1. - q_mp / (2. * (nose - focus)));
    let position = |rho: f64| {
        let q = q_mp * rho * rho / (rho * rho - invariant);
        DVec2::new(focus + 0.5 * (q - rho * rho / q), rho)
    };
    let mut lo = entry.y;
    let mut hi = (nose / b).sqrt();
    if position(hi).x > 1e-8 {
        return None;
    }
    for _ in 0..36 {
        let mid = (lo + hi) * 0.5;
        if position(mid).x > 0. {
            lo = mid;
        } else {
            hi = mid;
        }
    }
    let map = |rho: f64| {
        let p = position(rho);
        let dir = p.normalize();
        let radius = |r: f64, curvature: f64| {
            2. * r / (dir.x + (dir.x * dir.x + 4. * r * curvature * dir.y * dir.y).sqrt())
        };
        let outer = radius(nose, b);
        let inner = radius(mp.nose_re(), 0.5 / q_mp);
        let actual = mp.radius_re(dir.y.atan2(dir.x)).ok()?;
        let fraction = (p.length() - inner) / (outer - inner);
        if actual >= outer || !(-1e-8..=1.00000001).contains(&fraction) {
            return None;
        }
        let density = 0.8 + 0.2 * (4. * fraction).tanh();
        Some((dir * (actual + fraction * (outer - actual)), density))
    };
    // Tangential velocity is continuous at the shock. Apply Eq. 10 with
    // fractional depth measured outward from the magnetopause (0 to 1).
    let tangent = DVec2::new(-2. * b * entry.y, 1.).normalize();
    let downstream = (map(entry.y + 1e-5)?.0 - entry).normalize();
    let speed = -tangent.x / downstream.dot(tangent);
    if !(0.0..=1.).contains(&speed) || !speed.is_normal() {
        return None;
    }
    let mut points = Vec::with_capacity(97);
    let (mut prev, mut density) = map(entry.y)?;
    let mut time = 0.;
    points.push((0., entry.as_vec2()));
    for i in 1..=96 {
        let (p, d) = map(entry.y + (lo - entry.y) * i as f64 / 96.)?;
        time += p.distance(prev) * (d + density) * 0.5 / speed;
        points.push((time as f32, p.as_vec2()));
        (prev, density) = (p, d);
    }
    Some(Path { ring, points })
}

#[test]
fn flow_follows_the_shock_and_never_crosses_the_magnetopause() {
    for pressure in [0.6, 1.34, 3., 7.99] {
        for bz in [-14., -2., 9.] {
            let mp = Shue1998::new(pressure, bz).unwrap();
            let bs = Jelinek2012BowShock::new(pressure, 5.).unwrap();
            let tracks = paths(mp, bs);
            assert_eq!(tracks.len(), super::RINGS - 1);
            for path in tracks {
                assert!(path.sample(-1.).is_none());
                assert_eq!(path.sample(0.), Some(path.points[0].1));
                assert!(path.points.last().unwrap().1.x.abs() < 1e-5);
                for pair in path.points.windows(2) {
                    assert!(pair[1].0 > pair[0].0);
                    let p = path
                        .sample((pair[0].0 + pair[1].0) * 0.5)
                        .unwrap()
                        .as_dvec2();
                    assert!(p.length() > mp.radius_re(p.y.atan2(p.x)).unwrap());
                    assert!(p.y < bs.cylindrical_radius_re(p.x).unwrap());
                }
            }
        }
    }
}
