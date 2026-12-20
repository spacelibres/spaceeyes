//! Scientific-space annotation visibility, independent of floating-origin rendering.
use bevy::math::DVec3;

// Stretch along the rotated pole to turn the ellipsoid into a sphere.
// Positions here are ICRF, not display coordinates.
#[derive(Clone, Copy)]
pub(crate) struct Spheroid {
    pub center: DVec3,
    pub radius: f64,
    axis: DVec3,
    stretch: f64,
}

impl Spheroid {
    pub fn new(center: DVec3, radius: f64, axis: DVec3, ratio: f64) -> Self {
        Self {
            center,
            radius,
            axis,
            stretch: ratio.recip() - 1.,
        }
    }

    pub fn body(id: &str, state: &crate::ObjectState) -> Self {
        let ratio = crate::runtime::polar_ratio(id);
        let axis = if ratio == 1. {
            DVec3::Z
        } else {
            state.orientation_wxyz.map_or(DVec3::Z, |[w, x, y, z]| {
                bevy::math::DQuat::from_xyzw(x, y, z, w).normalize() * DVec3::Z
            })
        };
        Self::new(
            DVec3::from_array(state.position_km),
            state.radius_km,
            axis,
            ratio,
        )
    }

    pub fn expand(self, v: DVec3) -> DVec3 {
        if self.stretch == 0. {
            v
        } else {
            v + self.axis * (self.stretch * self.axis.dot(v))
        }
    }

    pub fn entry(self, origin: DVec3, dir: DVec3) -> Option<f64> {
        let offset = self.expand(self.center - origin);
        let d = self.expand(dir);
        let a = d.length_squared();
        let along = offset.dot(d);
        if along <= 0. || self.radius <= 0. {
            return None;
        }
        // Cross product avoids cancellation for a distant, small silhouette.
        let disc = a * self.radius * self.radius - offset.cross(d).length_squared();
        if disc <= 0. {
            return None;
        }
        let t = (along - disc.sqrt()) / a;
        (t > 0.).then_some(t)
    }
}

pub(crate) fn occluded(
    camera: DVec3,
    target: DVec3,
    spheres: &[(String, Spheroid)],
    id: &str,
) -> bool {
    let ray = target - camera;
    spheres
        .iter()
        .any(|(other, body)| other != id && body.entry(camera, ray).is_some_and(|t| t < 1.))
}

#[derive(Default)]
pub(crate) struct Fade {
    pub alpha: f32,
    visible: bool,
}
impl Fade {
    pub fn update(&mut self, coverage: f32, allowed: bool, selected: bool, dt: f32) -> f32 {
        if selected {
            self.visible = false;
            self.alpha = 0.;
            return 0.;
        }
        self.visible = allowed && coverage < if self.visible { 0.12 } else { 0.10 };
        let target = if self.visible { 1. } else { 0. };
        self.alpha += (target - self.alpha) * (1. - (-dt.clamp(0., 0.1) / 0.09).exp());
        self.alpha
    }
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn rotated_limb_matches_all_catalog_axes() {
        for (id, a, b) in [
            ("saturn", 60268., 54364.),
            ("jupiter", 71492., 66854.),
            ("uranus", 25559., 24973.),
            ("neptune", 24764., 24341.),
            ("mars", 3396.19, 3376.2),
            ("earth", 6378.137, 6356.752),
            ("mercury", 2439.4, 2439.4),
            ("venus", 6051.8, 6051.8),
        ] {
            let body = Spheroid::new(DVec3::ZERO, a, DVec3::Y, crate::runtime::polar_ratio(id));
            let hits = |x, y| body.entry(DVec3::new(x, y, 3. * a), -DVec3::Z).is_some();
            assert!(hits(0., b - 0.001) && !hits(0., b + 0.001), "{id}");
            assert!(hits(a - 0.001, 0.) && !hits(a + 0.001, 0.), "{id}");
        }
    }
    #[test]
    fn foreground_only_occludes_other_body() {
        let s = vec![(
            "front".into(),
            Spheroid::new(DVec3::Z * 5., 1., DVec3::Z, 1.),
        )];
        assert!(occluded(DVec3::ZERO, DVec3::new(0., 0., 10.), &s, "back"));
        assert!(!occluded(DVec3::ZERO, DVec3::new(0., 0., 5.), &s, "front"));
        assert!(!occluded(DVec3::ZERO, DVec3::new(0., 0., 2.), &s, "near"));
    }
    #[test]
    fn near_far_hysteresis_and_interaction_threshold() {
        let mut f = Fade::default();
        for _ in 0..30 {
            f.update(0.08, true, false, 0.016);
        }
        assert!(f.alpha > 0.9);
        f.update(0.11, true, false, 0.016);
        assert!(f.visible);
        for _ in 0..30 {
            f.update(0.13, true, false, 0.016);
        }
        assert!(f.alpha < 0.1);
        f.update(0.11, true, false, 0.016);
        assert!(!f.visible);
    }
}

#[cfg(test)]
mod regression_tests {
    use super::*;
    #[test]
    fn disallowed_label_declines_and_projection_reset_restarts_fade() {
        let mut fade = Fade::default();
        for _ in 0..50 {
            fade.update(0., true, false, 0.016);
        }
        let previous = fade.alpha;
        let declining = fade.update(0., false, false, 0.016);
        assert!(declining > 0.5 && declining < previous);
        // Projection rejection discards this state, so re-entry starts translucent.
        let mut reset = Fade::default();
        assert!(reset.update(0., true, false, 0.016) < 0.5);
    }
}

#[cfg(test)]
mod selection_tests {
    use super::*;
    #[test]
    fn selecting_hides_immediately_and_deselecting_only_restores_at_distance() {
        let mut f = Fade::default();
        for _ in 0..40 {
            f.update(0.01, true, false, 0.016);
        }
        assert!(f.alpha > 0.9);
        assert_eq!(f.update(0.01, true, true, 0.016), 0.);
        for _ in 0..40 {
            f.update(0.2, true, false, 0.016);
        }
        assert_eq!(f.alpha, 0.);
        for _ in 0..40 {
            f.update(0.05, true, false, 0.016);
        }
        assert!(f.alpha > 0.9);
    }
}

/// Wide Sun focus is still overview for the near/selection fade rule.
pub(crate) fn solar_overview(focused: Option<&str>, near: bool) -> bool {
    focused.is_none() || (focused == Some("sun") && !near)
}

/// A subpixel body is represented by a screen marker, not removed.
pub(crate) fn marker_projection_valid(radius_px: f32) -> bool {
    radius_px.is_finite() && radius_px >= 0.
}
#[cfg(test)]
mod raster_tests {
    #[test]
    fn subpixel_satellite_keeps_its_marker() {
        use super::marker_projection_valid;
        assert!(marker_projection_valid(0.000001));
        assert!(marker_projection_valid(1.2));
        assert!(marker_projection_valid(1.));
        assert!(marker_projection_valid(0.000001));
        assert!(!marker_projection_valid(f32::NAN));
    }
}
