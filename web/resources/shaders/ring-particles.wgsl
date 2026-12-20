// Ring particles are not a solid Lambertian sheet. A view/light half-vector
// approximates the contributing particle microfacets; Bevy still supplies the
// actual incident light, PBR response, alpha handling and color processing.
// This display approximation is not a calibrated ring scattering model.
#import bevy_pbr::{
    forward_io::{VertexOutput, FragmentOutput},
    pbr_fragment::pbr_input_from_standard_material,
    pbr_functions::{alpha_discard, apply_pbr_lighting, main_pass_post_lighting_processing},
    mesh_view_bindings::lights,
}
#import "shaders/solar-lighting.wgsl" as solar_lighting

@group(#{MATERIAL_BIND_GROUP}) @binding(100)
var<uniform> particle_response: vec4<f32>;
@group(#{MATERIAL_BIND_GROUP}) @binding(101)
var<uniform> solar_direction: solar_lighting::IncidentLight;

@group(#{MATERIAL_BIND_GROUP}) @binding(102)
var<uniform> local_sun: vec4<f32>;

@fragment
fn fragment(in: VertexOutput, @builtin(front_facing) is_front: bool) -> FragmentOutput {
    var radial = in;
#ifdef VERTEX_UVS_A
    let radius = length(in.uv * 2.0 - 1.0) * particle_response.y;
    let u = (radius - particle_response.w) / (particle_response.y - particle_response.w);
    // Preserve the plane UV for the planetary shadow. The PBR sampler
    // selects a radial mip from the projected pixel footprint.
    radial.uv = vec2<f32>(u,0.5);
    let edge_width = max(fwidth(u),0.00001);
#endif
    var pbr = pbr_input_from_standard_material(radial, is_front);
#ifdef VERTEX_UVS_A
    let coverage = clamp(0.5 + min(u,1.0-u) / edge_width,0.0,1.0);
    pbr.material.base_color.a *= coverage;
    if pbr.material.base_color.a <= 0.0 { discard; }
#endif
    pbr.material.base_color = alpha_discard(pbr.material, pbr.material.base_color);
    if lights.n_directional_lights > 0u {
        let light = normalize(select(lights.directional_lights[0].direction_to_light, solar_direction.direction.xyz, solar_direction.radiometry.x > 0.0));
        let half_vector = light + pbr.V;
        if dot(half_vector, half_vector) > 0.000001 {
            pbr.N = normalize(mix(pbr.N, normalize(half_vector), particle_response.x));
        }
    }
    var out: FragmentOutput;
    var incident = solar_direction;
#ifdef VERTEX_UVS_A
    if local_sun.w > 0.0 {
        let xz = (in.uv * 2.0 - 1.0) * particle_response.y;
        let point = vec3<f32>(xz.x,0.0,xz.y * particle_response.z);
        let closest = point + local_sun.xyz * max(0.0, -dot(point,local_sun.xyz));
        let edge = max(0.003, length(point)*solar_direction.direction.w);
        incident.radiometry.y *= smoothstep(1.0-edge,1.0+edge,length(closest));
    }
#endif
    out.color = main_pass_post_lighting_processing(pbr, solar_lighting::corrected_lighting(pbr,incident));
    return out;
}
