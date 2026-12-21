use crate::{
    renderer::DisplayCamera,
    runtime::{CoreStore, SceneObject, polar_ratio},
    solar_lighting::SolarMaterials,
};
use bevy::{
    asset::{
        RenderAssetUsages,
        io::{
            AssetSourceBuilder,
            memory::{Dir, MemoryAssetReader},
        },
    },
    gltf::GltfLoaderSettings,
    prelude::*,
    render::render_resource::{Extent3d, TextureDimension, TextureFormat},
};
use std::{collections::HashMap, path::Path};

// Keep the three-coordinate wire format. A square atlas covers both
// viewport axes and must fit the browser texture and upload budget.
fn raster_side(bytes: usize) -> Option<u32> {
    let side = (bytes / 4).isqrt();
    (side > 0 && side <= 4096 && side * side * 4 == bytes).then_some(side as u32)
}

#[test]
fn validate_square_raster_uploads() {
    for side in [1024, 1536, 2048, 4096] {
        assert_eq!(raster_side(side * side * 4), Some(side as u32));
    }
    for bytes in [0, 7, 1024 * 1024 * 4 - 1, 4097 * 4097 * 4] {
        assert_eq!(raster_side(bytes), None);
    }
}

type Payload = ([f32; 16], Vec<u8>);
#[derive(Default)]
pub(crate) struct Stream {
    pub view: String,
    body: String,
    image: Option<(Vec4, Vec<u8>)>,
    models: HashMap<u32, Option<Payload>>,
    enabled: bool,
    clear: bool,
}
impl Stream {
    pub fn set(&mut self, body: &str, json: &str, data: Vec<u8>) -> Result<(), String> {
        if body.is_empty() {
            self.enabled = json == "true";
            self.reset();
            return Ok(());
        }
        if body != self.body {
            return Ok(());
        }
        #[derive(serde::Deserialize)]
        #[serde(rename_all = "camelCase")]
        enum Packet {
            Raster([f32; 3]),
            Model(u32, [f32; 16]),
            Keep(Vec<u32>),
        }
        match serde_json::from_str(json).map_err(|e| e.to_string())? {
            Packet::Raster([x, y, size])
                if raster_side(data.len()).is_some() && size > 0. && size <= 1. =>
            {
                self.image = Some((Vec4::new(x, y, size, polar_ratio(body) as f32), data));
            }
            Packet::Model(id, m)
                if data.starts_with(b"glTF")
                    && data.len() <= 8 * 1024 * 1024
                    && self.models.len() < 32 =>
            {
                self.models.insert(id, Some((m, data)));
            }
            Packet::Keep(ids) => self.models.retain(|id, _| ids.contains(id)),
            _ => return Err("Invalid surface tile".into()),
        }
        Ok(())
    }
    fn reset(&mut self) {
        self.clear = true;
        self.image = None;
        self.models.clear();
    }
}

#[derive(Resource, Default)]
struct Models {
    dir: Dir,
    active: HashMap<u32, (Entity, String)>,
    serial: u64,
}
pub fn install(app: &mut App) {
    let models = Models::default();
    let root = models.dir.clone();
    app.register_asset_source(
        "tiles",
        AssetSourceBuilder::new(move || Box::new(MemoryAssetReader { root: root.clone() })),
    )
    .insert_resource(models)
    .add_systems(
        Update,
        sync.after(crate::runtime::sync_scene)
            .before(crate::solar_lighting::sync_solar_materials),
    );
}

// ECEF Z-up meters -> display Y-up. GLB local Y-up first rotates to tile Z-up.
// Parent below the body cancels its polar scale since ECEF already includes it.
fn tile_transform(m: [f32; 16], radius: f32) -> Transform {
    let basis = Mat4::from_rotation_x(-std::f32::consts::FRAC_PI_2);
    Transform::from_matrix(
        Mat4::from_scale(Vec3::splat(1. / radius))
            * basis
            * Mat4::from_cols_array(&m)
            * basis.transpose(),
    )
}

#[allow(clippy::too_many_arguments)]
fn sync(
    mut commands: Commands,
    store: Res<CoreStore>,
    mut solar: ResMut<SolarMaterials>,
    mut images: ResMut<Assets<Image>>,
    mut models: ResMut<Models>,
    server: Res<AssetServer>,
    objects: Query<(Entity, &SceneObject, &Transform)>,
    cameras: Query<(&Transform, &Camera, &Projection), With<DisplayCamera>>,
) {
    let Ok(mut core) = store.0.lock() else { return };
    if !core.tiles.enabled && !core.tiles.clear {
        return;
    }
    let target = objects.iter().find(|(_, obj, _)| {
        core.tiles.enabled
            && Some(obj.id.as_str()) == core.focused_object()
            && matches!(
                obj.id.as_str(),
                "earth"
                    | "moon"
                    | "mars"
                    | "venus"
                    | "mercury"
                    | "jupiter"
                    | "saturn"
                    | "uranus"
                    | "neptune"
            )
    });
    let view = target.and_then(|(parent, obj, t)| {
        let (cam, camera, projection) = cameras.iter().next()?;
        let Projection::Perspective(p) = projection else {
            return None;
        };
        let eye = t.rotation.inverse() * (cam.translation - t.translation) / t.scale.x;
        if !eye.is_finite() || eye.length() > 18. {
            return None;
        }
        let r = core
            .object_state_at(&obj.id, core.clock().epoch())
            .ok()?
            .radius_km
            * 1000.;
        let dir = t.rotation.inverse() * cam.forward().as_vec3();
        let h = camera.physical_viewport_size()?.y;
        let json = serde_json::json!({
            "body":obj.id, "eye":[eye.x,-eye.z,eye.y], "dir":[dir.x,-dir.z,dir.y],
            "radius":r, "ratio":polar_ratio(&obj.id),
            "pixels":h as f32/(2.*(p.fov*0.5).tan()), "aspect":p.aspect_ratio, "fov":p.fov
        });
        Some((parent, obj.id.as_str(), r as f32, json.to_string()))
    });
    let stream = &mut core.tiles;
    let body = view.as_ref().map_or("", |v| v.1);
    if stream.body != body {
        stream.reset();
        stream.body = body.to_owned();
    }
    let clear = std::mem::take(&mut stream.clear);
    if clear {
        solar.overlay = None;
    }
    let dir = models.dir.clone();
    models.active.retain(|id, (entity, path)| {
        if !clear && stream.models.contains_key(id) {
            return true;
        }
        if let Ok(mut e) = commands.get_entity(*entity) {
            e.despawn();
        }
        dir.remove_asset(Path::new(path));
        false
    });
    let Some((parent, _, radius, json)) = view else {
        stream.view.clear();
        return;
    };
    stream.view = json;
    if let Some((rect, data)) = stream.image.take() {
        let side = raster_side(data.len()).expect("validated raster");
        let image = Image::new(
            Extent3d {
                width: side,
                height: side,
                depth_or_array_layers: 1,
            },
            TextureDimension::D2,
            data,
            TextureFormat::Rgba8UnormSrgb,
            RenderAssetUsages::RENDER_WORLD,
        );
        solar.overlay = Some((body.into(), rect, images.add(image)));
    }
    for (&id, slot) in &mut stream.models {
        let Some((matrix, bytes)) = slot.take() else {
            continue;
        };
        models.serial += 1;
        let path = format!("{}.glb", models.serial);
        dir.insert_asset(Path::new(&path), bytes);
        let scene: Handle<WorldAsset> = server
            .load_builder()
            .with_settings(|s: &mut GltfLoaderSettings| {
                s.load_cameras = false;
                s.load_lights = false;
            })
            .load(GltfAssetLabel::Scene(0).from_asset(format!("tiles://{path}")));
        let root = commands
            .spawn((
                Transform::from_scale(Vec3::new(1., 1. / polar_ratio(body) as f32, 1.)),
                Visibility::Inherited,
                ChildOf(parent),
                TileRoot,
            ))
            .id();
        commands.spawn((
            WorldAssetRoot(scene),
            tile_transform(matrix, radius),
            ChildOf(root),
        ));
        models.active.insert(id, (root, path));
        break;
    }
}
#[derive(Component)]
pub(crate) struct TileRoot;

#[test]
fn tile_units_and_axes() {
    let t = tile_transform(
        Mat4::from_translation(Vec3::new(0., 0., 6378137.)).to_cols_array(),
        6378137.,
    );
    assert!(t.translation.distance(Vec3::Y) < 1e-6);
    assert!(t.rotation.abs_diff_eq(Quat::IDENTITY, 1e-5));
}
