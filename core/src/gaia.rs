//! Direction-only Gaia DR3 supplement. NASA retains measured distances and parallax.
use crate::{
    runtime::CoreStore,
    starfield::{StarfieldLayer, StarfieldSpec},
};
use bevy::{
    asset::{AssetLoader, LoadContext, io::Reader},
    prelude::*,
};
use std::{collections::HashMap, sync::Arc};

#[derive(Asset, TypePath)]
pub(crate) struct Tile(Arc<StarfieldSpec>);
#[derive(Default, TypePath)]
pub(crate) struct Loader;
impl AssetLoader for Loader {
    type Asset = Tile;
    type Settings = ();
    type Error = std::io::Error;
    async fn load(
        &self,
        r: &mut dyn Reader,
        _: &(),
        _: &mut LoadContext<'_>,
    ) -> Result<Tile, Self::Error> {
        let mut b = vec![];
        r.read_to_end(&mut b).await?;
        decode(&b).ok_or_else(|| std::io::ErrorKind::InvalidData.into())
    }
    fn extensions(&self) -> &[&str] {
        &["gdr"]
    }
}
fn decode(b: &[u8]) -> Option<Tile> {
    if b.is_empty() || !b.len().is_multiple_of(12) || b.len() > 300000 {
        return None;
    }
    let n = b.len() / 12;
    let mut spec = StarfieldSpec {
        kind: Default::default(),
        source: "Gaia DR3".into(),
        frame: "ICRF".into(),
        positions_km: Vec::with_capacity(n * 3),
        colors_rgb: vec![1.; 3 * n],
        magnitudes: Vec::with_capacity(n),
        absolute_magnitudes: vec![],
    };
    for row in b.chunks_exact(12) {
        let f = |i: usize| f32::from_le_bytes(row[i..i + 4].try_into().unwrap());
        let (a, d, g) = (f(0), f(4), f(8));
        if !(0.0..=360.).contains(&a) || !(-90.0..=90.).contains(&d) || !(-5.0..=11.1).contains(&g)
        {
            return None;
        }
        let (y, x) = f64::from(a).to_radians().sin_cos();
        let (z, c) = f64::from(d).to_radians().sin_cos();
        spec.positions_km.extend([x * c, y * c, z]);
        spec.magnitudes.push(g);
    }
    Some(Tile(Arc::new(spec)))
}
pub(crate) const LIMITS: [f32; 7] = [6., 6.5, 7., 7.75, 8.5, 9.5, 11.1];
pub(crate) fn limit(legacy: f32) -> f32 {
    crate::sky_guide::LIMITS
        .iter()
        .position(|v| *v == legacy)
        .map_or(legacy, |i| LIMITS[i])
}
fn visible(id: usize, p: &PerspectiveProjection, rotation: Quat) -> bool {
    let a = (30. * (id % 12) as f32 + 15.).to_radians();
    let d = (30. * (id / 12 % 6) as f32 - 75.).to_radians();
    let dir = rotation.inverse() * Vec3::new(a.cos() * d.cos(), d.sin(), -a.sin() * d.cos());
    // Conservative cap covering the four tile corners plus a pan margin.
    let margin = 24f32.to_radians().sin();
    let y = p.fov / 2.;
    let x = (y.tan() * p.aspect_ratio).atan();
    dir.x.abs() * x.cos() + dir.z * x.sin() < margin
        && dir.y.abs() * y.cos() + dir.z * y.sin() < margin
}
#[derive(Default)]
pub(crate) struct Stream {
    pending: HashMap<usize, Handle<Tile>>,
    active: HashMap<usize, (String, String)>,
    failed: std::collections::HashSet<usize>,
}
pub(crate) fn stream(
    store: Res<CoreStore>,
    server: Res<AssetServer>,
    tiles: Res<Assets<Tile>>,
    lod: Res<crate::deep_lod::DeepSpaceLod>,
    camera: Query<(&Transform, &Projection), With<crate::renderer::DisplayCamera>>,
    mut state: Local<Stream>,
) {
    let Ok((pose, Projection::Perspective(p))) = camera.single() else {
        return;
    };
    let Ok(mut core) = store.0.lock() else { return };
    let enabled = core
        .starfields
        .values()
        .any(|v| v.spec.source.starts_with("NASA Eyes stars.0.bin "));
    let count = if !enabled {
        0
    } else if lod.current.max(lod.ready) >= 6 {
        288
    } else {
        72
    };
    let wanted = |i: usize| i < count && visible(i, p, pose.rotation);
    state.active.retain(|&i, key| {
        if wanted(i) {
            true
        } else {
            core.starfields.remove(key);
            false
        }
    });
    state.pending.retain(|&i, _| wanted(i));
    let mut added = false;
    for i in 0..count {
        if !wanted(i) || state.active.contains_key(&i) || state.failed.contains(&i) {
            continue;
        }
        if let Some(h) = state.pending.get(&i) {
            if server.load_state(h.id()).is_failed() {
                state.failed.insert(i);
                state.pending.remove(&i);
                continue;
            }
            if !added && let Some(tile) = tiles.get(h) {
                let key = (String::new(), i.to_string());
                core.starfield_revision += 1;
                let revision = core.starfield_revision;
                core.starfields.insert(
                    key.clone(),
                    StarfieldLayer {
                        revision,
                        spec: tile.0.clone(),
                    },
                );
                state.active.insert(i, key);
                state.pending.remove(&i);
                added = true;
            }
        } else if state.pending.len() < 3 {
            state
                .pending
                .insert(i, server.load(format!("gaia/{i}.gdr")));
        }
    }
}
#[test]
fn all_sky_load_and_validation() {
    let mut total = 0;
    let mut resident = Vec::with_capacity(288);
    for i in 0..288 {
        let bytes = std::fs::read(format!(
            "{}/../web/resources/gaia/{i}.gdr",
            env!("CARGO_MANIFEST_DIR")
        ))
        .unwrap();
        let t = decode(&bytes).unwrap();
        assert!(t.0.magnitudes.iter().all(|&g| (g >= 9.5) == (i >= 72)
            && (g >= 10.5) == (i >= 144)
            && (g >= 10.8) == (i >= 216)));
        total += t.0.magnitudes.len();
        resident.push(t);
        if i == 143 {
            assert_eq!(total, 619603);
        }
    }
    assert_eq!(total, 1_208_684);
    for fov in [10_f32, 45., 90.] {
        let p = PerspectiveProjection {
            fov: fov.to_radians(),
            aspect_ratio: 16. / 9.,
            ..default()
        };
        let mut seen = [false; 288];
        for i in 0..360 {
            let pose = Quat::from_rotation_y((i as f32).to_radians());
            let mut stars = 0;
            for (id, tile) in resident.iter().enumerate() {
                if visible(id, &p, pose) {
                    seen[id] = true;
                    stars += tile.0.magnitudes.len();
                }
            }
            assert!(stars > 0 && stars < total);
        }
        assert!(seen[144..].iter().any(|s| *s));
        assert_eq!(&seen[..72], &seen[144..216]);
        assert_eq!(&seen[..72], &seen[216..]);
    }
    assert!(decode(&[0; 11]).is_none());
    assert!(decode(&[255; 12]).is_none());
}
