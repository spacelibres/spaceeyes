//! Fixed sites use the same oblate reference surface and body orientation as sync_scene.
use crate::{
    Core, ObjectState,
    runtime::{display_rotation, polar_ratio},
};
use bevy::{math::DVec3, prelude::*};

#[derive(Clone)]
pub(crate) struct Observer {
    pub id: String,
    pub mode: String,
    pub latitude: f32,
    pub longitude: f32,
    pub track: Vec3,
}
impl Observer {
    pub fn new(core: &Core, mode: &str, latitude: f32, longitude: f32) -> Result<Self, String> {
        let id = core.camera_framing_target().ok_or("Missing target")?;
        let supported = match mode {
            "horizon" | "zenith" => matches!(
                id,
                "earth"
                    | "moon"
                    | "mercury"
                    | "venus"
                    | "mars"
                    | "jupiter"
                    | "saturn"
                    | "uranus"
                    | "neptune"
            ),
            "nadir" | "panorama" | "space" => {
                id == "sc_iss" && core.object_state_at("earth", core.clock().epoch()).is_ok()
            }
            _ => false,
        };
        if !supported || !(-90.0..=90.).contains(&latitude) || !(-180.0..=180.).contains(&longitude)
        {
            return Err("Invalid observation site".into());
        }
        Ok(Self {
            id: id.into(),
            mode: mode.into(),
            latitude,
            longitude,
            track: Vec3::ZERO,
        })
    }
    pub fn frame(&self, core: &Core, state: &ObjectState) -> Option<(Vec3, Quat, f32)> {
        if self.id == "sc_iss" {
            let earth = core.object_state_at("earth", core.clock().epoch()).ok()?;
            let r = DVec3::from_array(state.position_km) - DVec3::from_array(earth.position_km);
            let up = Vec3::new(r.x as f32, r.z as f32, -r.y as f32).try_normalize()?;
            let forward = up
                .cross(self.track)
                .cross(up)
                .try_normalize()
                .unwrap_or_else(|| up.any_orthonormal_vector());
            // Pitch toward the limb to keep both Earth and space visible.
            let pitch = if self.mode == "space" {
                65.
            } else {
                -((earth.radius_km / r.length())
                    .clamp(0., 1.)
                    .acos()
                    .to_degrees() as f32
                    + 8.)
            };
            return Some((
                Vec3::ZERO,
                Transform::IDENTITY.looking_to(forward, up).rotation,
                pitch.to_radians(),
            ));
        }
        let (eye, frame) = surface(self.latitude, self.longitude, polar_ratio(&self.id) as f32);
        let rotation = display_rotation(state.orientation_wxyz);
        Some((
            rotation * eye,
            rotation * frame,
            if self.mode == "zenith" {
                std::f32::consts::FRAC_PI_2
            } else {
                0.08
            },
        ))
    }
}
fn surface(latitude: f32, longitude: f32, b: f32) -> (Vec3, Quat) {
    let (s, c) = latitude.to_radians().sin_cos();
    let (y, x) = longitude.to_radians().sin_cos();
    let up = Vec3::new(c * x, s, -c * y);
    let north = Vec3::new(-s * x, c, s * y);
    let point = up * Vec3::new(1., b * b, 1.) / c.hypot(b * s);
    (
        point + up * 0.00002,
        Transform::IDENTITY.looking_to(north, up).rotation,
    )
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn sites_outside_ellipsoid_and_zenith_is_stable() {
        for lat in [-90., -45., 0., 45., 90.] {
            for lon in [-180., 0., 90., 180.] {
                let (eye, frame) = surface(lat, lon, 0.9);
                assert!((eye / Vec3::new(1., 0.9, 1.)).length() > 1.);
                let zenith =
                    frame * Quat::from_rotation_x(std::f32::consts::FRAC_PI_2) * Vec3::NEG_Z;
                assert!(zenith.dot(frame * Vec3::Y) > 0.99999);
            }
        }
        let (eye, frame) = surface(0., 90., 1.);
        assert!(eye.z < -1. && (frame * Vec3::NEG_Z).y > 0.999);
    }
}
