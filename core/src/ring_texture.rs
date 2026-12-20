//! Filter NASA radial profiles in texture space, preserving all 2048 original samples.
use crate::{VisualPhase, runtime::CoreStore};
use bevy::{
    asset::RenderAssetUsages,
    pbr::{ExtendedMaterial, MaterialExtension},
    prelude::*,
    render::render_resource::{AsBindGroup, Extent3d, Face, TextureDimension, TextureFormat},
    shader::ShaderRef,
};

pub(crate) type RingMaterial = ExtendedMaterial<StandardMaterial, RingParticles>;
#[derive(Asset, AsBindGroup, Reflect, Debug, Clone)]
pub(crate) struct RingParticles {
    #[uniform(100)]
    particle_response: Vec4,
    #[uniform(102)]
    local_sun: Vec4,
    #[uniform(101)]
    solar_direction: crate::solar_lighting::IncidentLight,
}
#[derive(Component)]
pub(crate) struct RingSolarSource(String);

pub(crate) fn sync_ring_light(
    store: Res<CoreStore>,
    query: Query<(&RingSolarSource, &MeshMaterial3d<RingMaterial>)>,
    mut materials: ResMut<Assets<RingMaterial>>,
) {
    let Ok(core) = store.0.lock() else {
        return;
    };
    for (source, handle) in &query {
        let direction = crate::solar_lighting::sample(&core, &source.0);
        let local = ring_sun(&core, &source.0);
        if let Some(mut material) = materials.get_mut(&handle.0)
            && (material.extension.solar_direction != direction
                || material.extension.local_sun != local)
        {
            material.extension.solar_direction = direction;
            material.extension.local_sun = local;
        }
    }
}
fn ring_sun(core: &crate::Core, id: &str) -> Vec4 {
    let epoch = core.clock().epoch();
    let (Ok(sun), Ok(body)) = (
        core.object_state_at("sun", epoch),
        core.object_state_at(id, epoch),
    ) else {
        return Vec4::ZERO;
    };
    let Some(direction) = crate::solar_lighting::solar_direction(
        bevy::math::DVec3::from_array(sun.position_km),
        bevy::math::DVec3::from_array(body.position_km),
    ) else {
        return Vec4::ZERO;
    };
    let mut local = crate::runtime::display_rotation(body.orientation_wxyz).inverse() * direction;
    local.y /= crate::runtime::polar_ratio(id) as f32;
    local.normalize().extend(1.)
}
impl MaterialExtension for RingParticles {
    fn fragment_shader() -> ShaderRef {
        "shaders/ring-particles.wgsl".into()
    }
}
#[derive(Component)]
pub(crate) struct PendingRing {
    pub object: String,
    pub revision: u64,
    pub image: Handle<Image>,
    pub opacity_image: Handle<Image>,
    pub inner: f32,
    pub outer: f32,
    pub bottom: bool,
}
pub(crate) fn resolve_rings(
    mut commands: Commands,
    store: Res<CoreStore>,
    server: Res<AssetServer>,
    mut images: ResMut<Assets<Image>>,
    mut materials: ResMut<Assets<RingMaterial>>,
    mut meshes: ResMut<Assets<Mesh>>,
    rings: Query<(Entity, &PendingRing)>,
) {
    let Ok(mut core) = store.0.lock() else {
        return;
    };
    for (entity, ring) in &rings {
        if core
            .visual_assignment(&ring.object)
            .is_none_or(|v| v.revision != ring.revision)
        {
            commands.entity(entity).despawn();
            continue;
        }
        if core
            .visual_status(&ring.object)
            .ok()
            .flatten()
            .is_some_and(|status| status.phase == VisualPhase::Failed)
        {
            commands.entity(entity).remove::<PendingRing>();
            continue;
        }
        if [&ring.image, &ring.opacity_image].iter().any(|image| {
            matches!(
                server.get_load_state(image.id()),
                Some(bevy::asset::LoadState::Failed(_))
            )
        }) {
            core.record_visual_status(
                &ring.object,
                ring.revision,
                VisualPhase::Failed,
                Some("ring texture load failed".into()),
            );
            commands.entity(entity).remove::<PendingRing>();
            continue;
        }
        let Some(source) = images.get(&ring.image) else {
            continue;
        };
        let Some(opacity) = images.get(&ring.opacity_image) else {
            continue;
        };
        let Ok(profile) = radial_profile(source, opacity) else {
            core.record_visual_status(
                &ring.object,
                ring.revision,
                VisualPhase::Failed,
                Some("ring texture pixel decode failed".into()),
            );
            commands.entity(entity).remove::<PendingRing>();
            continue;
        };
        let image = images.add(profile);
        let material = materials.add(ExtendedMaterial {
            base: StandardMaterial {
                base_color_texture: Some(image),
                alpha_mode: AlphaMode::Blend,
                cull_mode: Some(Face::Back),
                perceptual_roughness: 1.,
                ..default()
            },
            extension: RingParticles {
                particle_response: Vec4::new(
                    1.,
                    ring.outer,
                    if ring.bottom { -1. } else { 1. },
                    ring.inner,
                ),
                local_sun: ring_sun(&core, &ring.object),
                solar_direction: crate::solar_lighting::sample(&core, &ring.object),
            },
        });
        core.record_visual_part_ready(
            &ring.object,
            ring.revision,
            if ring.bottom {
                "ring-bottom"
            } else {
                "ring-top"
            },
        );
        commands
            .entity(entity)
            .insert((
                RingSolarSource(ring.object.clone()),
                Mesh3d(
                    meshes.add(
                        Plane3d::default()
                            .mesh()
                            .size(ring.outer * 2., ring.outer * 2.),
                    ),
                ),
                MeshMaterial3d(material),
                Transform::from_rotation(if ring.bottom {
                    Quat::from_rotation_x(std::f32::consts::PI)
                } else {
                    Quat::IDENTITY
                }),
                Visibility::Inherited,
            ))
            .remove::<PendingRing>();
    }
}

// Downsample alpha as coverage and weight colour by coverage in linear
// light. Empty gaps must not leak their RGB into neighbouring icy rings.
fn radial_profile(source: &Image, opacity: &Image) -> Result<Image, String> {
    let width = source.width();
    if width == 0 || opacity.width() != width || !width.is_power_of_two() {
        return Err("incompatible radial maps".into());
    }
    let mut pixels = Vec::with_capacity(width as usize * 8);
    for x in 0..width {
        pixels.extend_from_slice(&ring_pixel(
            crate::face_texture::rgba_pixel(source, x, 0)?,
            crate::face_texture::rgba_pixel(opacity, x, 0)?,
        ));
    }
    let mut level = width as usize;
    let mut start = 0;
    while level > 1 {
        for pair in 0..level / 2 {
            let i = start + pair * 8;
            let a = pixels[i + 3] as f32;
            let b = pixels[i + 7] as f32;
            for channel in i..i + 3 {
                let decode = |v: u8| Srgba::gamma_function(v as f32 / 255.);
                let linear = (decode(pixels[channel]) * a + decode(pixels[channel + 4]) * b)
                    / (a + b).max(1.);
                pixels.push((Srgba::gamma_function_inverse(linear) * 255.).round() as u8);
            }
            pixels.push(((a + b) * 0.5).round() as u8);
        }
        start += level * 4;
        level /= 2;
    }
    let mut image = Image::new_uninit(
        Extent3d {
            width,
            height: 1,
            depth_or_array_layers: 1,
        },
        TextureDimension::D2,
        TextureFormat::Rgba8UnormSrgb,
        RenderAssetUsages::RENDER_WORLD,
    );
    image.texture_descriptor.mip_level_count = width.ilog2() + 1;
    image.sampler = bevy::image::ImageSampler::linear();
    image.data = Some(pixels);
    Ok(image)
}

fn ring_pixel(color: [u8; 4], top: [u8; 4]) -> [u8; 4] {
    [color[0], color[1], color[2], top[3]]
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn radial_mips_preserve_source_and_ignore_transparent_colour() {
        let mut strip = Image::new(
            Extent3d {
                width: 2,
                height: 1,
                depth_or_array_layers: 1,
            },
            TextureDimension::D2,
            vec![255, 0, 0, 0, 0, 128, 0, 255],
            TextureFormat::Rgba8UnormSrgb,
            RenderAssetUsages::default(),
        );
        let result = radial_profile(&strip, &strip).unwrap();
        assert_eq!(result.texture_descriptor.mip_level_count, 2);
        assert_eq!(
            result.data.unwrap(),
            [255, 0, 0, 0, 0, 128, 0, 255, 0, 128, 0, 128]
        );
        strip.texture_descriptor.size.width = 3;
        assert!(radial_profile(&strip, &strip).is_err());
    }
    #[test]
    fn gray_bottom_uses_top_opacity_including_transparent_gaps() {
        assert_eq!(
            ring_pixel([60, 60, 60, 255], [220, 210, 200, 0]),
            [60, 60, 60, 0]
        );
        assert_eq!(
            ring_pixel([60, 60, 60, 255], [220, 210, 200, 100]),
            [60, 60, 60, 100]
        );
    }
}
