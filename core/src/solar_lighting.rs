//! Per-object solar sample; display coordinates use B(x,y,z)=(x,z,-y).
use crate::{
    VisualSpec,
    runtime::{CoreStore, DisplaySettings, SceneObject},
};
use bevy::{
    image::{ImageAddressMode, ImageLoaderSettings, ImageSampler},
    math::DVec3,
    pbr::{ExtendedMaterial, MaterialExtension},
    prelude::*,
    render::render_resource::{AsBindGroup, ShaderType},
    shader::ShaderRef,
};
use std::collections::{HashMap, HashSet};

pub(crate) fn solar_direction(sun: DVec3, body: DVec3) -> Option<Vec3> {
    let d = (sun - body).try_normalize()?;
    Some(Vec3::new(d.x as f32, d.z as f32, -d.y as f32))
}

pub(crate) type SolarMaterial = ExtendedMaterial<StandardMaterial, SolarSample>;
#[derive(Asset, AsBindGroup, Reflect, Debug, Clone)]
pub(crate) struct SolarSample {
    #[uniform(100)]
    pub light: IncidentLight,
    #[uniform(101)]
    pub exposure: SurfaceResponse,
    #[texture(102)]
    #[sampler(103)]
    aux_map: Option<Handle<Image>>,
    #[texture(104)]
    #[sampler(105)]
    detail: Option<Handle<Image>>,
    #[texture(106)]
    #[sampler(107)]
    cloud_flow: Option<Handle<Image>>,
    #[texture(108)]
    #[sampler(109)]
    tiles: Option<Handle<Image>>,
}
// Binding 101. Effective optical parameters for the visible surface or cloud
// deck, not measured BRDFs. RGB in linear space, twilight width in sin(elevation).
#[derive(Reflect, ShaderType, Debug, Clone, Copy, PartialEq)]
pub(crate) struct SurfaceResponse {
    // camera gain, perceptual roughness (0 = original material), reflectance, ocean
    optics: Vec4,
    // scattering colour and vertical optical depth
    haze: Vec4,
    // scattering colour near sunset and twilight width
    dusk: Vec4,
    earth: Vec4,
    // Detail weight, longitude offset, cloud contrast, ring inner radius.
    detail: Vec4,
    // Body-local direction to Sun in unit sphere coordinates, outer radius.
    rings: Vec4,
    atmosphere: Vec4,
    tile_rect: Vec4,
}

fn surface_response(id: &str, gain: f32) -> SurfaceResponse {
    let (rough, reflection, haze, dusk) = match id {
        "earth" => (0.86, 0.42, [0.16, 0.46, 1., 0.075], [1., 0.32, 0.09, 0.105]),
        "mars" => (0.94, 0.34, [1., 0.49, 0.23, 0.028], [0.42, 0.61, 1., 0.07]),
        "venus" => (0.81, 0.38, [1., 0.89, 0.62, 0.16], [1., 0.62, 0.31, 0.17]),
        "jupiter" => (0.89, 0.33, [1., 0.86, 0.73, 0.046], [1., 0.58, 0.33, 0.055]),
        "saturn" => (0.87, 0.34, [1., 0.88, 0.61, 0.061], [1., 0.7, 0.41, 0.065]),
        "uranus" => (0.84, 0.32, [0.5, 0.95, 1., 0.083], [0.41, 0.74, 1., 0.09]),
        "neptune" => (0.88, 0.33, [0.27, 0.56, 1., 0.071], [0.37, 0.53, 1., 0.085]),
        "mercury" => (0.96, 0.29, [0.; 4], [0.; 4]),
        "moon" => (0.99, 0.24, [0.; 4], [0.; 4]),
        _ => (0., 0., [0.; 4], [0.; 4]),
    };
    SurfaceResponse {
        optics: Vec4::new(gain, rough, reflection, if id == "earth" { 1. } else { 0. }),
        haze: Vec4::from_array(haze),
        dusk: Vec4::from_array(dusk),
        earth: Vec4::ZERO,
        detail: Vec4::ZERO,
        rings: Vec4::ZERO,
        atmosphere: Vec4::ZERO,
        tile_rect: Vec4::ZERO,
    }
}

#[test]
fn surface_profiles_isolate_earth_water_airless_rocks_and_original_models() {
    for id in [
        "earth", "mars", "venus", "jupiter", "saturn", "uranus", "neptune",
    ] {
        let p = surface_response(id, 1.);
        assert_eq!(p.optics.w > 0., id == "earth");
        assert!(p.haze.w > 0. && p.dusk.w > 0. && p.optics.y > 0.);
    }
    for id in ["moon", "mercury", "sc_iss", "sun", "titan"] {
        let p = surface_response(id, 0.75);
        assert_eq!(p.optics.x, 0.75);
        assert_eq!(p.optics.y > 0., matches!(id, "moon" | "mercury"));
        assert_eq!((p.haze, p.dusk, p.optics.w), (Vec4::ZERO, Vec4::ZERO, 0.));
    }
}

impl MaterialExtension for SolarSample {
    fn fragment_shader() -> ShaderRef {
        "shaders/solar-material.wgsl".into()
    }
}
#[derive(Clone, Copy, Hash, PartialEq, Eq)]
struct Key {
    owner: Entity,
    revision: u64,
    source: AssetId<StandardMaterial>,
}
#[derive(Component)]
pub(crate) struct SolarBinding {
    key: Key,
    tile: bool,
    body: String,
    source: Handle<StandardMaterial>,
}
// The base drift uses absolute TDB. The small-scale weather loop follows signed
// clock deltas at up to four visual seconds per real second, avoiding strobing
// at high warp. Discontinuous seeks reset to a reproducible loop position.
#[derive(Default)]
struct CloudMotion {
    last: Option<f64>,
    seconds: f64,
}

impl CloudMotion {
    fn advance(&mut self, epoch: f64, rate: f64) -> f32 {
        let speed = rate.abs().max(4.);
        let delta = epoch - self.last.replace(epoch).unwrap_or(f64::NEG_INFINITY);
        if delta.abs() > speed * 2. {
            self.seconds = epoch.rem_euclid(96.);
        } else {
            self.seconds = (self.seconds + delta * (4. / speed)).rem_euclid(96.);
        }
        (self.seconds / 96.) as f32
    }
}

#[test]
fn cloud_loop_pauses_reverses_and_limits_fast_playback() {
    let mut motion = CloudMotion::default();
    let start = motion.advance(851042672., 1.);
    let moved = motion.advance(851042677., 1.);
    assert_ne!(start, moved);
    assert_eq!(motion.advance(851042677., 0.), moved);
    assert_eq!(motion.advance(851042672., -1.), start);
    let warped = motion.advance(851046272., 3600.);
    assert!(((warped - start).rem_euclid(1.) - 4. / 96.).abs() < 1e-6);
    assert_eq!(motion.advance(0., 1.), 0.);
}

#[derive(Resource, Default)]
pub(crate) struct SolarMaterials {
    owned: HashMap<Key, Handle<SolarMaterial>>,
    pub(crate) overlay: Option<(String, Vec4, Handle<Image>)>,
    cloud_motion: CloudMotion,
    cloud_flow: Option<Handle<Image>>,
    streaming: HashMap<Key, DetailLod>,
}

#[derive(Default)]
struct DetailLod {
    pending: Option<Handle<Image>>,
    fade: f32,
}

// Periodic displacement in texture space, not a measured wind field.
// Evaluate in f64 before conversion so large TDB epochs retain sub-hour motion.
fn giant_weather(id: &str, epoch: f64) -> Vec4 {
    let (hours, amplitude, belts, ice) = match id {
        "jupiter" => (108., 0.006, 32., 0.),
        "saturn" => (82., 0.011, 25., 0.),
        "uranus" => (160., 0.004, 14., 1.),
        "neptune" => (68., 0.012, 19., 2.),
        _ => return Vec4::ZERO,
    };
    let phase = std::f64::consts::TAU * (epoch / (hours * 3600.)).rem_euclid(1.);
    Vec4::new(
        phase.sin() as f32 * amplitude,
        phase.cos() as f32 * amplitude,
        belts,
        ice,
    )
}

#[test]
fn giant_weather_wraps_without_seams_and_excludes_rocky_planets() {
    for (id, hours) in [
        ("saturn", 82.),
        ("jupiter", 108.),
        ("uranus", 160.),
        ("neptune", 68.),
    ] {
        let t = 846972800.;
        let a = giant_weather(id, t);
        assert!((giant_weather(id, t - hours * 3600.) - a).length() < 1e-6);
        assert_ne!(a, giant_weather(id, t + 3600.));
        assert_eq!(a, giant_weather(id, t));
    }
    assert_eq!(giant_weather("earth", 1.), Vec4::ZERO);
}

fn detail_weight(distance: f32) -> f32 {
    let t = ((14. - distance) / 10.).clamp(0., 1.);
    t * t * (3. - 2. * t)
}

#[test]
fn detail_lod_preserves_the_far_map_and_blends_monotonically() {
    assert_eq!(detail_weight(24.), 0.);
    assert_eq!(detail_weight(9.), 0.5);
    assert_eq!(detail_weight(4.), 1.);
    for i in 1..240 {
        let d = i as f32 / 10.;
        assert!(detail_weight(d) >= detail_weight(d + 0.1));
    }
}

impl DetailLod {
    fn update(
        &mut self,
        server: &AssetServer,
        id: &str,
        distance: f32,
        dt: f32,
        sample: &mut bevy::asset::AssetMut<SolarMaterial>,
    ) -> f32 {
        if distance > 24. {
            self.pending = None;
            self.fade = 0.;
            if sample.extension.detail.is_some() {
                sample.extension.detail = None;
            }
        } else if distance < 18. && self.pending.is_none() {
            self.pending = Some(
                server
                    .load_builder()
                    .with_settings(|s: &mut ImageLoaderSettings| {
                        s.sampler = ImageSampler::linear();
                        s.sampler.get_or_init_descriptor().address_mode_u =
                            ImageAddressMode::Repeat;
                    })
                    .load(format!("planet-lod/{id}.jpg")),
            );
        }
        if let Some(image) = &self.pending
            && server.is_loaded_with_dependencies(image.id())
        {
            if sample.extension.detail.is_none() {
                sample.extension.detail = Some(image.clone());
            }
            self.fade = (self.fade + dt * 2.5).min(1.);
        }
        detail_weight(distance) * self.fade
    }
}

const AU_KM: f64 = 149_597_870.7;

// Same uniform layout for PBR meshes and rings. xyz = direction, w = sin(solar half-angle).
#[derive(Reflect, ShaderType, Debug, Clone, Copy, PartialEq, Default)]
pub(crate) struct IncidentLight {
    direction: Vec4,
    // x = relative irradiance, y = visible fraction, z = exposure-compensated gain,
    // w = local inspection light radius in display units (zero outside spacecraft models)
    radiometry: Vec4,
}

// Advect the static cloud composite in geographic longitude. The 36-day
// circulation is a visual model. Use absolute TDB for pause, reverse and seek.
fn earth_layers(epoch: f64, distance: f32) -> Vec4 {
    let t = ((96. - distance) / 72.).clamp(0., 1.);
    let phase = (epoch / (36. * 86400.)).rem_euclid(1.);
    Vec4::new(t * t * (3. - 2. * t), phase as f32, 0., 0.)
}

#[test]
fn earth_motion_is_bounded_reversible_and_independent_of_frame_rate() {
    let day = 86400.;
    assert_eq!(earth_layers(0., 96.).x, 0.);
    assert_eq!(earth_layers(0., 24.).x, 1.);
    assert_eq!(earth_layers(-day, 60.), earth_layers(35. * day, 60.));
    assert_eq!(earth_layers(9. * day, 60.), Vec4::new(0.5, 0.25, 0., 0.));
}

fn relative_flux(distance: f64) -> f64 {
    (AU_KM / distance).powi(2)
}

// Compress the distance range to +/-1.4 stops. Never compensate for an eclipse.
fn display_gain(flux: f64) -> f64 {
    (1.4 * (flux.log2() / 6.).tanh()).exp2()
}

// Uniform solar disc, circular overlap in the local angular plane (radians).
fn visible_fraction(s: f64, b: f64, d: f64) -> f64 {
    if d >= s + b {
        return 1.;
    }
    if d <= (s - b).abs() {
        return (1. - (b / s).powi(2)).max(0.);
    }
    let x = (d * d + s * s - b * b) / (2. * d);
    let cap =
        |r: f64, h: f64| r * r * (h / r).clamp(-1., 1.).acos() - h * (r * r - h * h).max(0.).sqrt();
    (1. - (cap(s, x) + cap(b, d - x)) / (std::f64::consts::PI * s * s)).clamp(0., 1.)
}

use crate::label_visibility::Spheroid as Blocker;

fn sunlight_at(observer: DVec3, sun: DVec3, radius: f64, blockers: &[Blocker]) -> IncidentLight {
    let Some(direction) = solar_direction(sun, observer) else {
        return IncidentLight::default();
    };
    let ray = sun - observer;
    let distance = ray.length();
    let sine = (radius / distance).clamp(0., 1.);
    let mut visible = 1_f64;
    // Dominant occultation only. Reject off-axis bodies before inverse trig.
    for body in blockers {
        let v = body.center - observer;
        let r = body.radius;
        let along = v.dot(ray);
        let range = v.length();
        if along <= 0. || range >= distance || range == 0. {
            continue;
        }
        let cross = v.cross(ray).length();
        if cross > r * distance + range * radius {
            continue;
        }
        // The pole stretch makes the central-ray limb exact. Retain the
        // circular solar disc approximation for the narrow penumbra.
        let local_v = body.expand(v);
        let local_ray = body.expand(ray);
        visible = visible.min(visible_fraction(
            sine.asin(),
            (r / local_v.length()).min(1.).asin(),
            local_v
                .cross(local_ray)
                .length()
                .atan2(local_v.dot(local_ray)),
        ));
        if visible == 0. {
            break;
        }
    }
    let flux = relative_flux(distance.max(radius));
    IncidentLight {
        direction: direction.extend(sine as f32),
        radiometry: Vec4::new(flux as f32, visible as f32, display_gain(flux) as f32, 0.),
    }
}

fn sample_with(core: &crate::Core, id: &str, blockers: &[Blocker]) -> IncidentLight {
    let epoch = core.clock().epoch();
    let (Ok(sun), Ok(body)) = (
        core.object_state_at("sun", epoch),
        core.object_state_at(id, epoch),
    ) else {
        return IncidentLight::default();
    };
    sunlight_at(
        DVec3::from_array(body.position_km),
        DVec3::from_array(sun.position_km),
        sun.radius_km,
        blockers,
    )
}

pub(crate) fn sample(core: &crate::Core, id: &str) -> IncidentLight {
    sample_with(core, id, &[])
}

// Match camera framing in floating-origin units. Do not use the model bound
// as a physical occulting radius or feed the inspection light into dynamics.
fn inspection_radius(spec: Option<&VisualSpec>, radius_km: f64, units_per_km: f64) -> f32 {
    let Some(VisualSpec::Model {
        framing_radius_km, ..
    }) = spec
    else {
        return 0.;
    };
    let radius = (framing_radius_km.unwrap_or(radius_km) * units_per_km) as f32;
    if radius.is_finite() && radius > 0. {
        radius
    } else {
        0.
    }
}

// Camera response to incident light in real seconds, independent of playback.
fn adapt_ev(previous: f32, direct: f32, dt: f32) -> f32 {
    let target = (0.12 - 0.32 * direct).clamp(-0.55, 0.12);
    let tau = if target < previous { 0.22 } else { 0.65 };
    previous + (target - previous) * (1. - (-dt / tau).exp())
}

#[test]
fn exposure_tracks_real_time_without_overshoot() {
    let a = adapt_ev(0., 1., 0.1);
    assert!(a < 0. && a > -0.2);
    assert!((adapt_ev(a, 1., 0.1) - adapt_ev(0., 1., 0.2)).abs() < 1e-6);
    assert!(adapt_ev(a, 0., 0.1) > a);
}

/// One extension per (object revision, original material). Source maps and all
/// StandardMaterial fields remain authoritative, including asynchronous faces.
#[allow(clippy::too_many_arguments)]
pub(crate) fn sync_solar_materials(
    mut commands: Commands,
    time: Option<Res<Time<Real>>>,
    mut ev: Local<f32>,
    store: Res<CoreStore>,
    settings: Res<DisplaySettings>,
    sources: Res<Assets<StandardMaterial>>,
    mut materials: ResMut<Assets<SolarMaterial>>,
    mut events: MessageReader<AssetEvent<StandardMaterial>>,
    original: Query<(Entity, &MeshMaterial3d<StandardMaterial>)>,
    server: Option<Res<AssetServer>>,
    camera: Query<&GlobalTransform, With<crate::renderer::DisplayCamera>>,
    mut atlas: Local<Option<Handle<Image>>>,
    bound: Query<(&SolarBinding, Option<&GlobalTransform>)>,
    hierarchy: Query<(
        Option<&ChildOf>,
        Option<&SceneObject>,
        Has<crate::surface_tiles::TileRoot>,
    )>,
    mut cache: ResMut<SolarMaterials>,
) {
    let Ok(core) = store.0.lock() else {
        return;
    };
    let weather_phase = cache
        .cloud_motion
        .advance(core.clock().epoch(), core.clock().rate());
    let dirty: HashSet<_> = events
        .read()
        .filter_map(|event| match event {
            AssetEvent::Added { id }
            | AssetEvent::Modified { id }
            | AssetEvent::LoadedWithDependencies { id } => Some(*id),
            _ => None,
        })
        .collect();
    let mut active = HashSet::new();
    let mut lights = HashMap::new();
    let mut blockers = None;
    let mut light_for = |id: &str| {
        if !id.starts_with("sc_") {
            return sample(&core, id);
        }
        let bodies = blockers.get_or_insert_with(|| {
            core.object_ids()
                .filter(|id| *id != "sun" && !id.starts_with("sc_"))
                .filter_map(|id| {
                    core.object_state_at(id, core.clock().epoch())
                        .ok()
                        .map(|state| Blocker::body(id, state))
                })
                .collect::<Vec<_>>()
        });
        let mut light = sample_with(&core, id, bodies);
        if let Ok(state) = core.object_state_at(id, core.clock().epoch()) {
            light.radiometry.w = inspection_radius(
                core.visual_assignment(id).map(|a| &a.spec),
                state.radius_km,
                settings.units_per_km,
            );
        }
        light
    };
    let focus = core.focused_object().filter(|id| id.starts_with("sc_"));
    if let Some(id) = focus {
        let light = light_for(id);
        lights.insert(id, light);
        let dt = time.as_ref().map_or(0., |t| t.delta_secs().min(0.25));
        *ev = adapt_ev(*ev, light.radiometry.y * light.radiometry.z, dt);
    } else {
        *ev = 0.;
    }
    let gain = ev.exp2();
    let exposure_for = |id: &str| surface_response(id, if focus == Some(id) { gain } else { 1. });
    for (binding, transform) in &bound {
        active.insert(binding.key);
        let light = *lights
            .entry(binding.body.as_str())
            .or_insert_with(|| light_for(&binding.body));
        if let Some(handle) = cache.owned.get(&binding.key)
            && let Some(mut material) = materials.get_mut(handle)
        {
            let mut exposure = exposure_for(&binding.body);
            if !binding.tile
                && matches!(
                    binding.body.as_str(),
                    "earth"
                        | "mercury"
                        | "venus"
                        | "mars"
                        | "jupiter"
                        | "saturn"
                        | "uranus"
                        | "neptune"
                )
                && let (Some(server), Some(model), Some(view)) =
                    (&server, transform, camera.iter().next())
            {
                let (scale, rotation, _) = model.to_scale_rotation_translation();
                let radius = scale.abs().max_element();
                let distance = view.translation().distance(model.translation()) / radius;
                if radius > 0. && distance.is_finite() {
                    let dt = time.as_ref().map_or(0.016, |t| t.delta_secs().min(0.1));
                    if distance < 18. || cache.streaming.contains_key(&binding.key) {
                        let weight = cache.streaming.entry(binding.key).or_default().update(
                            server,
                            &binding.body,
                            distance,
                            dt,
                            &mut material,
                        );
                        exposure.detail.x = weight;
                        if weight > 0. {
                            exposure.atmosphere =
                                giant_weather(&binding.body, core.clock().epoch());
                        }
                    }
                    if binding.body == "jupiter" {
                        // Match the Great Red Spot longitude in the base cube.
                        exposure.detail.y = -0.292;
                        exposure.detail.z = 1.09;
                    }
                    if binding.body == "saturn" {
                        exposure.detail.z = 1.18;
                        if let Some(VisualSpec::Sphere {
                            ring_assets: Some(ids),
                            ring_inner_radius_ratio: Some(inner),
                            ring_outer_radius_ratio: Some(outer),
                            ..
                        }) = core.visual_assignment("saturn").map(|a| &a.spec)
                            && let Some(asset) = core.asset_descriptor(&ids[0])
                        {
                            if material.extension.aux_map.is_none() {
                                let strip = server.load::<Image>(asset.path.clone());
                                if server.is_loaded_with_dependencies(strip.id()) {
                                    material.extension.aux_map = Some(strip);
                                }
                            }
                            if material.extension.aux_map.is_some() {
                                exposure.detail.w = *inner as f32;
                                let mut sun = rotation.inverse() * light.direction.truncate();
                                sun.y /= crate::runtime::polar_ratio("saturn") as f32;
                                exposure.rings = sun.extend(*outer as f32);
                            }
                        }
                    }
                }
                if binding.body == "earth" && distance.is_finite() && distance < 128. {
                    let map = atlas.get_or_insert_with(|| {
                        server
                            .load_builder()
                            .with_settings(|settings: &mut ImageLoaderSettings| {
                                settings.is_srgb = false;
                                settings.sampler = ImageSampler::linear();
                                settings.sampler.get_or_init_descriptor().address_mode_u =
                                    ImageAddressMode::Repeat;
                            })
                            .load("earth-layers.png")
                    });
                    // Never block preparation of the base globe on the optional atlas.
                    if server.is_loaded_with_dependencies(map.id()) {
                        if material.extension.aux_map.is_none() {
                            material.extension.aux_map = Some(map.clone());
                        }
                        exposure.earth = earth_layers(core.clock().epoch(), distance);
                        if distance < 24. {
                            let flow = cache.cloud_flow.get_or_insert_with(|| {
                                server
                                    .load_builder()
                                    .with_settings(|s: &mut ImageLoaderSettings| {
                                        s.is_srgb = false;
                                        s.sampler = ImageSampler::linear();
                                        s.sampler.get_or_init_descriptor().address_mode_u =
                                            ImageAddressMode::Repeat;
                                    })
                                    .load("earth-cloud-flow.webp")
                            });
                            if server.is_loaded_with_dependencies(flow.id()) {
                                material
                                    .extension
                                    .cloud_flow
                                    .get_or_insert_with(|| flow.clone());
                                exposure.earth.z = weather_phase;
                                let t = ((24. - distance) / 14.).clamp(0., 1.);
                                exposure.earth.w = t * t * (3. - 2. * t);
                            }
                        }
                    }
                }
            }
            if binding.tile {
                exposure = surface_response("", 1.);
            } else if let Some((body, rect, map)) = &cache.overlay
                && body == &binding.body
            {
                exposure.tile_rect = *rect;
                if material.extension.tiles.as_ref() != Some(map) {
                    material.extension.tiles = Some(map.clone());
                }
            } else if material.extension.tiles.is_some() {
                material.extension.tiles = None;
            }
            if material.extension.exposure != exposure {
                material.extension.exposure = exposure;
            }
            if material.extension.light != light {
                material.extension.light = light;
            }
            if dirty.contains(&binding.source.id())
                && let Some(source) = sources.get(&binding.source)
            {
                material.base = source.clone();
            }
        }
    }
    for (entity, handle) in &original {
        let Some(source) = sources.get(&handle.0) else {
            continue;
        };
        if source.unlit {
            continue;
        }
        let mut current = Some(entity);
        let mut owner = None;
        let mut tile = false;
        for _ in 0..128 {
            let Some(entity) = current else {
                break;
            };
            let Ok((parent, object, is_tile)) = hierarchy.get(entity) else {
                break;
            };
            tile |= is_tile;
            if let Some(object) = object {
                owner = Some((entity, object));
                break;
            }
            current = parent.map(ChildOf::parent);
        }
        let Some((owner, object)) = owner else {
            continue;
        };
        // Never attach to the procedural Sun's self-emissive surface.
        if core.visual_assignment(&object.id).is_some_and(|a| {
            matches!(
                a.spec,
                VisualSpec::Sphere {
                    stellar: Some(_),
                    ..
                }
            )
        }) {
            continue;
        }
        let revision = core.visual_assignment(&object.id).map_or(0, |a| a.revision);
        let key = Key {
            owner,
            revision,
            source: handle.0.id(),
        };
        active.insert(key);
        let light = *lights
            .entry(object.id.as_str())
            .or_insert_with(|| light_for(&object.id));
        let material = cache
            .owned
            .entry(key)
            .or_insert_with(|| {
                materials.add(SolarMaterial {
                    base: source.clone(),
                    extension: SolarSample {
                        light,
                        aux_map: None,
                        detail: None,
                        cloud_flow: None,
                        tiles: None,
                        exposure: exposure_for(&object.id),
                    },
                })
            })
            .clone();
        commands
            .entity(entity)
            .remove::<MeshMaterial3d<StandardMaterial>>()
            .insert((
                MeshMaterial3d(material),
                SolarBinding {
                    tile,
                    key,
                    body: object.id.clone(),
                    source: handle.0.clone(),
                },
            ));
    }
    cache.streaming.retain(|key, _| active.contains(key));
    cache.owned.retain(|key, handle| {
        if active.contains(key) {
            true
        } else {
            materials.remove(handle.id());
            false
        }
    });
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn inspection_radius_tracks_camera_scale_without_lighting_placeholders() {
        let mut model = VisualSpec::Model {
            asset_id: "iss".into(),
            scene: 0,
            scale_km_per_unit: 0.001,
            framing_radius_km: Some(0.05),
            mesh_collision: false,
        };
        assert_eq!(inspection_radius(Some(&model), 0.01, 100.), 5.);
        assert_eq!(inspection_radius(None, 0.01, 100.), 0.);
        if let VisualSpec::Model {
            framing_radius_km, ..
        } = &mut model
        {
            *framing_radius_km = None;
        }
        assert_eq!(inspection_radius(Some(&model), 0.01, 100.), 1.);
        assert_eq!(
            inspection_radius(Some(&model), 0.01, 1. / AU_KM),
            (0.01 / AU_KM) as f32
        );
    }

    #[test]
    fn distance_is_physical_while_exposure_is_bounded() {
        assert_eq!(relative_flux(AU_KM), 1.);
        assert_eq!(relative_flux(AU_KM * 2.), 0.25);
        assert!((relative_flux(AU_KM * 0.1) - 100.).abs() < 1e-12);
        assert_eq!(display_gain(1.), 1.);
        assert!(display_gain(1e-6) > 0.37 && display_gain(1e6) < 2.65);
        let near = sunlight_at(DVec3::ZERO, DVec3::X * 7e6, 695700., &[]);
        assert!((near.direction.w - 0.09938571).abs() < 1e-6);
        assert!(near.radiometry.z > 2.);
    }

    #[test]
    fn satellite_crosses_earth_shadow_without_brightening_the_umbra() {
        let light = |angle: f64| {
            sunlight_at(
                DVec3::ZERO,
                DVec3::X * AU_KM,
                695700.,
                &[Blocker::new(
                    DVec3::new(angle.cos(), angle.sin(), 0.) * 6800.,
                    6371.,
                    DVec3::Z,
                    1.,
                )],
            )
        };
        let limb = (6371_f64 / 6800.).asin();
        assert_eq!(light(0.).radiometry.y, 0.);
        assert_eq!(light(std::f64::consts::PI).radiometry.y, 1.);
        assert!((light(limb).radiometry.y - 0.5).abs() < 0.002);
        assert!(light(limb - 0.002).radiometry.y < light(limb + 0.002).radiometry.y);
        assert_eq!(light(0.).radiometry.z, 1.);
        assert_eq!(light(0.).direction.truncate(), Vec3::X);
    }

    #[test]
    fn saturn_polar_clearance_does_not_trigger_a_false_eclipse() {
        let light = |axis| {
            sunlight_at(
                DVec3::ZERO,
                DVec3::X * AU_KM,
                695700.,
                &[Blocker::new(
                    DVec3::new(100000., 0., 57000.),
                    60268.,
                    axis,
                    crate::runtime::polar_ratio("saturn"),
                )],
            )
        };
        assert_eq!(light(DVec3::Z).radiometry.y, 1.);
        assert_eq!(light(DVec3::Y).radiometry.y, 0.);
    }
    #[test]
    fn annular_tangent_and_background_blockers() {
        assert_eq!(visible_fraction(0.01, 0.005, 0.), 0.75);
        assert_eq!(visible_fraction(0.01, 0.01, 0.02), 1.);
        let light = sunlight_at(
            DVec3::ZERO,
            DVec3::X * AU_KM,
            695700.,
            &[Blocker::new(DVec3::X * 2. * AU_KM, 2e6, DVec3::Z, 1.)],
        );
        assert_eq!(light.radiometry.y, 1.);
    }
    #[test]
    fn shared_source_maps_remain_isolated_per_body_and_owned_assets_are_released() {
        let mut core = crate::Core::default();
        core.open_session_with_permissions("s", "p", crate::SessionPermissions::default())
            .unwrap();
        for (id, x) in [("sun", 0.), ("earth", 1e8), ("mars", -1e8)] {
            core.register_object("s", id).unwrap();
            core.set_object_state(
                "s",
                id,
                crate::ObjectState {
                    position_km: [x, 0., 0.],
                    radius_km: 1.,
                    epoch_tdb_seconds: 0.,
                    coverage_tdb_seconds: [0., 1.],
                    orientation_wxyz: None,
                    frame: "ICRF".into(),
                    source: "lighting fixture".into(),
                },
            )
            .unwrap();
        }
        let mut app = App::new();
        app.insert_resource(CoreStore(std::sync::Arc::new(std::sync::Mutex::new(core))))
            .init_resource::<DisplaySettings>()
            .init_resource::<Assets<StandardMaterial>>()
            .init_resource::<Assets<SolarMaterial>>()
            .init_resource::<SolarMaterials>()
            .add_message::<AssetEvent<StandardMaterial>>()
            .add_systems(Update, sync_solar_materials);
        let source = app
            .world_mut()
            .resource_mut::<Assets<StandardMaterial>>()
            .add(StandardMaterial {
                metallic: 0.68,
                perceptual_roughness: 0.37,
                alpha_mode: AlphaMode::Blend,
                normal_map_texture: Some(Handle::default()),
                double_sided: true,
                ..default()
            });
        let earth = app
            .world_mut()
            .spawn((
                SceneObject { id: "earth".into() },
                MeshMaterial3d(source.clone()),
            ))
            .id();
        let mars = app
            .world_mut()
            .spawn((
                SceneObject { id: "mars".into() },
                MeshMaterial3d(source.clone()),
            ))
            .id();
        app.update();
        let a = app
            .world()
            .get::<MeshMaterial3d<SolarMaterial>>(earth)
            .unwrap()
            .0
            .clone();
        let b = app
            .world()
            .get::<MeshMaterial3d<SolarMaterial>>(mars)
            .unwrap()
            .0
            .clone();
        assert_ne!(a.id(), b.id());
        let assets = app.world().resource::<Assets<SolarMaterial>>();
        assert_eq!(
            assets.get(&a).unwrap().extension.light.direction.truncate(),
            -Vec3::X
        );
        assert_eq!(
            assets.get(&b).unwrap().extension.light.direction.truncate(),
            Vec3::X
        );
        for material in [assets.get(&a).unwrap(), assets.get(&b).unwrap()] {
            assert_eq!(material.base.metallic, 0.68);
            assert_eq!(material.base.perceptual_roughness, 0.37);
            assert_eq!(material.base.alpha_mode, AlphaMode::Blend);
            assert!(material.base.double_sided);
            assert!(material.base.normal_map_texture.is_some());
        }
        app.world_mut()
            .resource_mut::<Assets<StandardMaterial>>()
            .get_mut(&source)
            .unwrap()
            .perceptual_roughness = 0.19;
        app.world_mut()
            .write_message(AssetEvent::<StandardMaterial>::Modified { id: source.id() });
        app.update();
        assert_eq!(
            app.world()
                .resource::<Assets<SolarMaterial>>()
                .get(&a)
                .unwrap()
                .base
                .perceptual_roughness,
            0.19
        );
        app.world_mut().entity_mut(earth).despawn();
        app.update();
        assert_eq!(app.world().resource::<Assets<SolarMaterial>>().len(), 1);
        app.world_mut().entity_mut(mars).despawn();
        app.update();
        assert_eq!(app.world().resource::<Assets<SolarMaterial>>().len(), 0);
        assert!(app.world().resource::<SolarMaterials>().owned.is_empty());
    }
    #[test]
    fn opposite_bodies_receive_opposite_sunlight_without_a_camera_origin() {
        let sun = DVec3::new(1e8, 2e8, 0.);
        assert!(
            solar_direction(sun, sun + DVec3::X * 1e8)
                .unwrap()
                .distance(-Vec3::X)
                < 1e-6
        );
        assert!(
            solar_direction(sun, sun - DVec3::X * 1e8)
                .unwrap()
                .distance(Vec3::X)
                < 1e-6
        );
        assert!(solar_direction(sun, sun).is_none());
    }
    #[test]
    fn scientific_subtraction_precedes_f32_and_is_translation_invariant() {
        let body = DVec3::new(3e8, -2e8, 7e7);
        let sun = body + DVec3::new(0.01, -0.02, 0.03);
        let a = solar_direction(sun, body).unwrap();
        let b = solar_direction(sun - body, DVec3::ZERO).unwrap();
        assert!(a.distance(b) < 1e-6);
    }
}
