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
struct SurfaceResponse {
    optics: vec4<f32>,
    haze: vec4<f32>,
    dusk: vec4<f32>,
}
@group(#{MATERIAL_BIND_GROUP}) @binding(101)
var<uniform> surface: SurfaceResponse;

// The current Earth cube has RGB only. Soft blue dominance rejects neutral
// ice and clouds and avoids a hard threshold at mixed coastal texels.
fn planetary_material(input: PbrInput) -> PbrInput {
    var p = input;
    if surface.optics.y <= 0.0 { return p; }
    var water = 0.0;
    if surface.optics.w > 0.0 {
        let c = p.material.base_color.rgb;
        water = smoothstep(0.008, 0.064, c.b - max(c.r, c.g))
            * (1.0 - smoothstep(0.19, 0.5, c.g));
    }
    p.material.perceptual_roughness = mix(surface.optics.y, 0.31, water);
    // Water F0 ~ 0.02 in Bevy's 0.16 * reflectance^2 convention.
    p.material.reflectance = vec3<f32>(mix(surface.optics.z, 0.354, water));
    return p;
}

// Single scattering over the visible disk. Bound the slant column at the
// horizon using a finite spherical layer instead of a divergent 1/cosine.
fn atmospheric_light(p: PbrInput, lit: vec3<f32>) -> vec3<f32> {
    let light = solar_direction.radiometry;
    if surface.haze.w <= 0.0 || light.x <= 0.0 { return lit; }
    let mu = clamp(dot(p.N, p.V), 0.0, 1.0);
    let sun = solar_direction.direction.xyz;
    let altitude = dot(p.N, sun);
    let width = surface.dusk.w;
    let daylight = smoothstep(-width, width, altitude);
    let twilight = 1.0 - smoothstep(0.0, width * 1.7, abs(altitude));
    let column = 2.0 / (sqrt(mu * mu + 0.012) + mu);
    let transmittance = exp(-surface.haze.w * column);
    let cos_theta = dot(sun, p.V);
    let phase = 0.75 * (1.0 + cos_theta * cos_theta);
    let tint = mix(surface.haze.rgb, surface.dusk.rgb, twilight);
    let source = tint * phase * daylight * light.y * light.z * (0.19 + 0.38 * (1.0 - mu));
    return mix(source, lit, transmittance);
}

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
    let combined = (lit + headroom * fill) * surface.optics.x;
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
        pbr = planetary_material(pbr);
        let lit = solar_lighting::corrected_lighting(pbr, solar_direction);
        out.color = vec4<f32>(inspection_fill(pbr, atmospheric_light(pbr, lit.rgb), solar_direction.radiometry.w), lit.a);
    }
    out.color = main_pass_post_lighting_processing(pbr, out.color);
    return out;
}
