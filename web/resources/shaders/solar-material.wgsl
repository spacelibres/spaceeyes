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
@group(#{MATERIAL_BIND_GROUP}) @binding(101)
var<uniform> camera_gain: vec4<f32>;

// Analytic studio reflections in camera space. A rough surface reflects a
// broader, dimmer light. No extra texture fetch or scene light is required.
fn panel(alignment: f32, width: f32) -> f32 {
    let falloff = width / (width + max(0.0, 1.0 - alignment));
    return falloff * falloff;
}

fn inspection_fill(p: PbrInput, lit: vec3<f32>, radius: f32) -> vec3<f32> {
    if radius <= 0.0 { return lit; }
    let range_radii = length(view.world_position - p.world_position.xyz) / radius;
    if range_radii >= 22.0 { return lit; }
    let proximity = 1.0 - smoothstep(5.0, 22.0, range_radii);
    let n = (view.view_from_world * vec4<f32>(p.N, 0.0)).xyz;
    let v = (view.view_from_world * vec4<f32>(p.V, 0.0)).xyz;
    let r = reflect(-v, n);
    let key = normalize(vec3<f32>(-0.48, 0.65, 0.78));
    let rim = normalize(vec3<f32>(0.86, 0.34, -0.44));
    let cool = vec3<f32>(0.70, 0.84, 1.0);
    let base = p.material.base_color.rgb;
    let metal = p.material.metallic;
    let rough = p.material.perceptual_roughness;
    let width = 0.035 + 0.28 * rough * rough;

    // Indirect bounce retains texture contrast and baked cavity occlusion.
    let diffuse = vec3<f32>(0.30) + 1.30 * max(dot(n, key), 0.0)
        + cool * (0.19 + 0.68 * max(dot(n, rim), 0.0));
    // Reserve most of the metal response for reflections, not diffuse fill.
    let bounce = base * diffuse * p.diffuse_occlusion * (1.0 - 0.48 * metal);

    // Dielectric reflections stay neutral even on dark paint. Metals tint
    // their reflections. Use the normal mapped surface for grazing highlights.
    let grazing = 1.0 - clamp(dot(p.N, p.V), 0.0, 1.0);
    let f0 = mix(vec3<f32>(0.04), base, metal);
    let fresnel = mix(f0, vec3<f32>(1.0), grazing * grazing * grazing * grazing * grazing);
    let reflection = panel(dot(r, key), width) + cool * panel(dot(r, rim), width * 0.6);
    let specular = fresnel * (0.13 + reflection * mix(3.1, 0.42, rough)) * p.specular_occlusion;

    // Roll off the added light independently from direct solar illumination.
    let peak = max(lit.r, max(lit.g, lit.b));
    // Preserve Bevy's prefiltered environment. Fade the studio reflection
    // where the mapped surface already reflects a bright environment.
    let reflection_weight = 1.0 - 0.65 * smoothstep(0.05, 0.55, peak) * (1.0 - rough);
    let fill = bounce * (vec3<f32>(1.0) - fresnel * 0.18) + specular * reflection_weight;
    let headroom = 1.0 / (1.0 + 0.75 * max(fill.r, max(fill.g, fill.b)) + 4.0 * peak);
    // A gentle shoulder before the display tonemapper keeps detail in bright
    // foil without clipping individual channels or flattening the dark side.
    let combined = (lit + headroom * fill) * camera_gain.x;
    let exposed = solar_lighting::filmic_highlights(combined, 0.34, 0.17);
    return mix(lit, exposed, proximity);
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
