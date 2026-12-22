use crate::{Core, StarfieldSpec};
use bevy::{math::DVec3, prelude::*};
use std::collections::HashMap;

pub(crate) const LIMITS: [f32; 7] = [6.0, 6.4, 6.8, 7.25, 7.58, 7.82, 8.03];
#[derive(serde::Deserialize)]
pub(crate) struct Catalog {
    pub edges: Vec<[[f32; 3]; 2]>,
    names: Vec<([f32; 3], String, String, String)>,
    layers: HashMap<String, Vec<Option<i16>>>,
}
impl Catalog {
    pub fn parse(json: &str) -> Result<Self, String> {
        if json.len() > 800_000 {
            return Err("Oversize sky guide".into());
        }
        let data: Self = serde_json::from_str(json).map_err(|e| e.to_string())?;
        if data.names.len() != 89
            || data.edges.len() != 743
            || data.layers.len() != 6
            || data
                .edges
                .iter()
                .flatten()
                .any(|d| (Vec3::from_array(*d).length_squared() - 1.).abs() > 0.001)
        {
            return Err("Invalid sky guide".into());
        }
        Ok(data)
    }
}
#[derive(Default)]
pub(crate) struct Guide {
    pub catalog: Option<Catalog>,
    pub hidden: bool,
    pub language: String,
}
impl Guide {
    pub fn opacity(&self, km: f64) -> f32 {
        // Earth-based figures lose meaning as stellar parallax becomes large.
        if self.hidden {
            0.
        } else {
            ((1.0e13 - km) / 9.0e12).clamp(0., 1.) as f32
        }
    }
    pub fn magnitudes(&self, spec: &StarfieldSpec) -> Option<&[Option<i16>]> {
        let (_, hash) = spec
            .source
            .strip_prefix("NASA Eyes stars.")?
            .split_once(" SHA256 ")?;
        let data = self.catalog.as_ref()?.layers.get(hash)?;
        (data.len() == spec.magnitudes.len()).then_some(data)
    }
}
fn display(p: Vec3) -> Vec3 {
    Vec3::new(p.x, p.z, -p.y)
}
fn icrf(p: Vec3) -> DVec3 {
    DVec3::new(p.x as f64, -p.z as f64, p.y as f64)
}

#[derive(Default)]
pub(crate) struct StarIndex {
    // Keyed by the monotonic core layer revision. Only scan declinations
    // inside the pointer cone, enlarged by the maximum layer parallax.
    bands: HashMap<u64, (f64, Vec<(f64, usize)>)>,
}
impl StarIndex {
    fn nearest(
        &mut self,
        core: &Core,
        eye: DVec3,
        ray: DVec3,
        tolerance: f64,
        limit: f32,
    ) -> Option<String> {
        self.bands
            .retain(|r, _| core.starfields.values().any(|layer| layer.revision == *r));
        let mut best = tolerance * tolerance;
        let mut result = None;
        for layer in core.starfields.values() {
            let spec = &layer.spec;
            let gaia = spec.source == "Gaia DR3";
            if !gaia && !spec.source.starts_with("NASA Eyes stars.") {
                continue;
            }
            let (min_range, stars) = self.bands.entry(layer.revision).or_insert_with(|| {
                let mut min_range = f64::INFINITY;
                let mut stars: Vec<_> = spec
                    .positions_km
                    .chunks_exact(3)
                    .enumerate()
                    .map(|(i, p)| {
                        let r = DVec3::from_slice(p).length();
                        min_range = min_range.min(r);
                        (p[2] / r, i)
                    })
                    .collect();
                stars.sort_unstable_by(|a, b| a.0.total_cmp(&b.0));
                (min_range, stars)
            });
            let eye = if gaia { DVec3::ZERO } else { eye };
            let limit = if gaia {
                crate::gaia::limit(limit)
            } else {
                limit
            };
            let width = tolerance + 2. * eye.length() / *min_range;
            let start = stars.partition_point(|(z, _)| *z < ray.z - width);
            let g = core.guide.magnitudes(spec);
            for &(z, i) in &stars[start..] {
                if z > ray.z + width {
                    break;
                }
                if spec.magnitudes[i] > limit {
                    continue;
                }
                let delta = DVec3::from_slice(&spec.positions_km[3 * i..]) - eye;
                let d = delta.normalize_or_zero().distance_squared(ray);
                if d < best {
                    best = d;
                    result = Some(match g.and_then(|v| v[i]) {
                        Some(m) => format!("Gaia DR3  G {:.3} mag", f32::from(m) * 0.001),
                        None if gaia => format!("Gaia DR3  G {:.3} mag", spec.magnitudes[i]),
                        None => format!("NASA Eyes  {:.2} mag", spec.magnitudes[i]),
                    });
                }
            }
        }
        result
    }

    #[allow(clippy::too_many_arguments)]
    pub fn annotate(
        &mut self,
        core: &Core,
        cam: &Camera,
        pose: &GlobalTransform,
        eye: DVec3,
        viewport: Vec2,
        cursor: Option<[f32; 2]>,
        lod: Option<&crate::deep_lod::DeepSpaceLod>,
        spheres: &[(String, crate::label_visibility::Spheroid)],
        fits: impl Fn(Vec2, Vec2) -> bool,
        labels: &mut Vec<(String, String, Vec2)>,
        alpha: &mut HashMap<String, f32>,
    ) {
        let Some(catalog) = &core.guide.catalog else {
            return;
        };
        let fade = core.guide.opacity(eye.length());
        if fade <= 0.
            || !core
                .starfields
                .values()
                .any(|l| l.spec.source.starts_with("NASA Eyes stars.0.bin "))
        {
            return;
        }
        let visible = |dir: Vec3| {
            !spheres
                .iter()
                .any(|(_, body)| body.entry(eye, icrf(dir)).is_some())
        };
        let mut add = |key: String, text: String, center: Vec2, opacity: f32| {
            let size = crate::screen_layout::label_size(&text);
            let pos = center - size * 0.5;
            if pos.min_element() < 0. || (pos + size).cmpgt(viewport).any() || !fits(pos, size) {
                return;
            }
            if labels.iter().any(|(id, v, a)| {
                let origin = crate::screen_layout::label_origin(id, *a);
                (origin + crate::screen_layout::label_size(v))
                    .cmpgt(pos)
                    .all()
                    && (pos + size).cmpgt(origin).all()
            }) {
                return;
            }
            alpha.insert(key.clone(), opacity * fade);
            labels.push((key, text, pos - Vec2::new(12., -4.)));
        };
        if let Some(cursor) = cursor {
            let px = Vec2::from_array(cursor) * viewport;
            if let (Ok(ray), Ok(other)) = (
                cam.viewport_to_world(pose, px),
                cam.viewport_to_world(pose, px + Vec2::X * 7.),
            ) && visible(*ray.direction)
                && fits(px, Vec2::ONE)
                && let Some(text) = self.nearest(
                    core,
                    eye,
                    icrf(*ray.direction),
                    ray.direction.distance(*other.direction) as f64,
                    lod.map_or(8.03, |l| {
                        LIMITS[if l.blend > 0.5 { l.ready } else { l.current }.min(6) as usize]
                    }),
                )
            {
                let padding = crate::screen_layout::label_size(&text) * 0.5 + Vec2::splat(5.);
                if viewport.cmpgt(padding * 2.).all() {
                    add(
                        "@mag".into(),
                        text,
                        (px - Vec2::Y * 26.).clamp(padding, viewport - padding),
                        0.96,
                    );
                }
            }
        }
        for (i, (dir, cn, tw, la)) in catalog.names.iter().enumerate() {
            let dir = display(Vec3::from_array(*dir));
            let local = pose.rotation().inverse() * dir;
            if local.z >= 0. {
                continue;
            }
            let clip = cam.clip_from_view() * local.extend(0.);
            let center = (clip.truncate().truncate() / clip.w * Vec2::new(0.5, -0.5)
                + Vec2::splat(0.5))
                * viewport;
            if center.min_element() < 0. || center.cmpgt(viewport).any() || !visible(dir) {
                continue;
            }
            let name = match core.guide.language.as_str() {
                "zh-CN" => cn,
                "zh-TW" => tw,
                _ => la,
            };
            add(format!("@sky{i}"), name.clone(), center, 0.43);
        }
    }
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn hover_checks_direction_lod_and_catalog_identity() {
        let mut core = Core::default();
        let mut catalog =
            Catalog::parse(include_str!("../../web/public/sky-guide-dr3.json")).unwrap();
        catalog.layers.insert("test".into(), vec![Some(3142), None]);
        core.guide.catalog = Some(catalog);
        let mut index = StarIndex::default();
        core.starfields.insert(
            ("s".into(), "stars.0.bin".into()),
            crate::starfield::StarfieldLayer {
                revision: 1,
                spec: std::sync::Arc::new(StarfieldSpec {
                    kind: crate::starfield::StarfieldKind::Star,
                    frame: "ICRF".into(),
                    source: "NASA Eyes stars.0.bin SHA256 test".into(),
                    positions_km: vec![1e15, 0., 0., 0., 1e15, 0.],
                    colors_rgb: vec![1.; 6],
                    magnitudes: vec![3., 7.],
                    absolute_magnitudes: vec![1., 2.],
                }),
            },
        );
        assert_eq!(
            index
                .nearest(&core, DVec3::ZERO, DVec3::X, 0.01, 6.)
                .as_deref(),
            Some("Gaia DR3  G 3.142 mag")
        );
        assert!(
            index
                .nearest(&core, DVec3::ZERO, DVec3::Y, 0.01, 6.)
                .is_none()
        );
        assert_eq!(
            index
                .nearest(&core, DVec3::ZERO, DVec3::Y, 0.01, 8.)
                .as_deref(),
            Some("NASA Eyes  7.00 mag")
        );
        assert!(
            index
                .nearest(&core, DVec3::ZERO, DVec3::NEG_X, 0.01, 8.)
                .is_none()
        );
    }
    #[test]
    fn catalog_and_parallax_fade() {
        let catalog = Catalog::parse(include_str!("../../web/public/sky-guide-dr3.json")).unwrap();
        assert_eq!(catalog.layers.values().flatten().flatten().count(), 40388);
        let guide = Guide::default();
        assert_eq!(guide.opacity(1.5e8), 1.);
        assert_eq!(guide.opacity(1.1e13), 0.);
        assert_eq!(
            Guide {
                hidden: true,
                ..Default::default()
            }
            .opacity(0.),
            0.
        );
    }
}
