#import bevy_pbr::{
    mesh_view_bindings::view,
    pbr_types::PbrInput,
    forward_io::{VertexOutput, FragmentOutput},
    pbr_fragment::pbr_input_from_standard_material,
    pbr_functions::{alpha_discard, main_pass_post_lighting_processing},
    pbr_types::STANDARD_MATERIAL_FLAGS_UNLIT_BIT,
}
#import "shaders/solar-lighting.wgsl" as solar_lighting

@group(#{MATERIAL_BIND_GROUP}) @binding(100)
var<uniform> solar_direction: solar_lighting::IncidentLight;

// Broad camera-relative softbox for inspecting a nearby spacecraft. Distance
// is measured at the fragment so the fade also works on large articulated wings.
// This runs after solar occlusion, before tonemapping, and emits no scene light.
fn inspection_fill(p: PbrInput, lit: vec3<f32>, radius: f32) -> vec3<f32> {
    if radius <= 0.0 { return lit; }
    let distance = length(view.world_position - p.world_position.xyz) / radius;
    let proximity = 1.0 - smoothstep(5.0, 22.0, distance);
    let luminance = dot(lit, vec3<f32>(0.2126, 0.7152, 0.0722));
    // Suppress the aid on already exposed surfaces, including camera flood light.
    let weight = proximity / (1.0 + 14.0 * max(luminance, 0.0));
    let n = (view.view_from_world * vec4<f32>(p.N, 0.0)).xyz;
    let key = normalize(vec3<f32>(-0.48, 0.65, 0.78));
    let diffuse = 0.22 + 0.78 * max(0.0, dot(n, key));
    let reflected = (view.view_from_world * vec4<f32>(reflect(-p.V, p.N), 0.0)).xyz;
    let softbox = max(0.0, dot(reflected, key));
    let gloss = mix(softbox * softbox, softbox, p.material.perceptual_roughness);
    let response = mix(diffuse, 0.18 + 0.48 * diffuse + 0.52 * gloss, p.material.metallic);
    let fill = p.material.base_color.rgb * p.diffuse_occlusion * response;
    return lit + vec3<f32>(0.21, 0.23, 0.26) * weight * fill;
}

@fragment
fn fragment(in: VertexOutput, @builtin(front_facing) is_front: bool) -> FragmentOutput {
    var pbr = pbr_input_from_standard_material(in, is_front);
    pbr.material.base_color = alpha_discard(pbr.material, pbr.material.base_color);
    var out: FragmentOutput;
    if (pbr.material.flags & STANDARD_MATERIAL_FLAGS_UNLIT_BIT) != 0u {
        out.color = pbr.material.base_color;
    } else {
        let lit = solar_lighting::corrected_lighting(pbr, solar_direction);
        out.color = vec4<f32>(inspection_fill(pbr, lit.rgb, solar_direction.radiometry.w), lit.a);
    }
    out.color = main_pass_post_lighting_processing(pbr, out.color);
    return out;
}
