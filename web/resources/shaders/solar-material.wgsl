#import bevy_pbr::{
    mesh_view_bindings::view,
    mesh_functions::get_local_from_world,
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
    earth: vec4<f32>,
    detail: vec4<f32>,
    rings: vec4<f32>,
    atmosphere: vec4<f32>,
    tile_rect: vec4<f32>,
}
@group(#{MATERIAL_BIND_GROUP}) @binding(101)
var<uniform> surface: SurfaceResponse;

@group(#{MATERIAL_BIND_GROUP}) @binding(102) var aux_map: texture_2d<f32>;
@group(#{MATERIAL_BIND_GROUP}) @binding(103) var aux_sampler: sampler;

@group(#{MATERIAL_BIND_GROUP}) @binding(104) var detail_map: texture_2d<f32>;
@group(#{MATERIAL_BIND_GROUP}) @binding(105) var detail_sampler: sampler;

// Face projection maps local display xyz to geographic (x,-z,y).
// R = surface specularity, G = night intensity, B = cloud opacity.
// Keep land and lights on the solid body while advecting the cloud field.
fn globe_normal(uv: vec2<f32>) -> vec3<f32> {
    let lon = uv.x * 6.2831853;
    let lat = (0.5 - uv.y) * 3.14159265;
    return vec3<f32>(cos(lat)*cos(lon), cos(lat)*sin(lon), sin(lat));
}

fn geographic_uv(n: vec3<f32>) -> vec2<f32> {
    let d = vec3<f32>(n.x,-n.z,n.y);
    return vec2<f32>(0.5 + atan2(d.y,d.x) / 6.2831853,
                           0.5 - asin(clamp(d.z,-1.0,1.0)) / 3.14159265);
}

// Ray from the oblate globe to the Sun, intersecting the local ring plane.
// Sample NASA's actual radial optical profile including the Cassini gap.
fn ring_shadow(n: vec3<f32>) -> f32 {
    let sun = surface.rings.xyz;
    if abs(sun.y) < 0.0001 || n.y * sun.y >= 0.0 { return 1.0; }
    let r = length(n.xz - sun.xz * (n.y / sun.y));
    let u = (r - surface.detail.w) / (surface.rings.w - surface.detail.w);
    if u < 0.0 || u > 1.0 { return 1.0; }
    // Average over the finite solar disc rather than tracing a hard point shadow.
    let penumbra = min(0.012,abs(n.y)*solar_direction.direction.w /
        (sun.y*sun.y*(surface.rings.w-surface.detail.w)));
    let opacity = 0.5 * textureSampleLevel(aux_map,aux_sampler,vec2<f32>(u,0.5),0.0).a
        + 0.25 * textureSampleLevel(aux_map,aux_sampler,vec2<f32>(u-penumbra*0.5,0.5),0.0).a
        + 0.25 * textureSampleLevel(aux_map,aux_sampler,vec2<f32>(u+penumbra*0.5,0.5),0.0).a;
    return 1.0 - 0.78 * opacity * smoothstep(0.0001, 0.01, abs(sun.y));
}

// Bounded zonal motion keeps weather features recognisable across long
// time jumps. The ice giants use softer, wider bands than the gas giants.
fn cloud_uv(coord: vec2<f32>, latitude: f32) -> vec2<f32> {
    let wind = surface.atmosphere;
    if wind.z <= 0.0 { return coord; }
    let zone = latitude * wind.z;
    let wave = wind.x * sin(zone) + 0.42 * wind.y * cos(1.7 * zone);
    var flow = (1.0 - latitude * latitude) * wave;
    if surface.detail.y < 0.0 {
        // Keep the vortex core fixed in the same longitude as the base map.
        let delta = vec2<f32>(fract(coord.x - 0.37 + 0.5) - 0.5, coord.y - 0.62);
        flow *= smoothstep(0.035,0.10,length(delta));
    }
    return coord + vec2<f32>(flow,0.0);
}

fn ice_clouds(rgb: vec3<f32>, latitude: f32, mu: f32) -> vec3<f32> {
    let kind = surface.atmosphere.w;
    if kind < 0.5 { return rgb; }
    let limb = 1.0 - clamp(mu,0.0,1.0);
    let polar = smoothstep(0.55,0.96,abs(latitude));
    if kind < 1.5 {
        let haze = 0.20 * polar + 0.11 * limb * limb;
        return mix(rgb,vec3<f32>(0.55,0.84,0.87),haze);
    }
    // Boost the contrast of bands already present in the Neptune map.
    let deep = rgb * vec3<f32>(0.86,0.93,1.04);
    let clouds = smoothstep(0.13,0.44,rgb.g);
    return mix(deep, rgb * 1.12,clouds) + vec3<f32>(0.014,0.034,0.053) * limb * limb;
}

@group(#{MATERIAL_BIND_GROUP}) @binding(106) var cloud_flow: texture_2d<f32>;
@group(#{MATERIAL_BIND_GROUP}) @binding(107) var flow_sampler: sampler;

@group(#{MATERIAL_BIND_GROUP}) @binding(108) var tile_map: texture_2d<f32>;
@group(#{MATERIAL_BIND_GROUP}) @binding(109) var tile_sampler: sampler;

fn weather_frame(uv: vec2<f32>, frame: f32) -> vec3<f32> {
    // Clamp to the first/last texel centres so bilinear filtering never
    // reaches another frame at the poles. Longitude repeats at the seam.
    let v = (frame + clamp(uv.y, 0.5 / 256.0, 255.5 / 256.0)) / 16.0;
    return (textureSampleLevel(cloud_flow, flow_sampler, vec2<f32>(uv.x,v), 0.0).rgb
            * 255.0 - 128.0) / 127.0;
}

fn earth_layers(map_uv: vec2<f32>) -> vec3<f32> {
    let ground = textureSampleLevel(aux_map, aux_sampler, map_uv, 0.0);
    let wind = vec2<f32>(surface.earth.y, 0.0);
    let uv = map_uv - wind;
    var flow = vec3<f32>(0.0);
    if surface.earth.w > 0.0 {
        let frame = fract(surface.earth.z) * 16.0;
        let next = (floor(frame) + 1.0) % 16.0;
        flow = mix(weather_frame(uv, floor(frame)), weather_frame(uv, next),
                   fract(frame)) * surface.earth.w;
    }
    let offset = flow.xy * vec2<f32>(0.009, 0.005);
    let cloud = textureSampleLevel(aux_map, aux_sampler, uv - offset, 0.0).b;
    let opacity = cloud + 0.72 * flow.z * cloud * (1.0 - cloud);
    return vec3<f32>(ground.rg, opacity);
}

fn planetary_material(input: PbrInput, layers: vec3<f32>) -> PbrInput {
    var p = input;
    if surface.optics.y <= 0.0 { return p; }
    var water = 0.0;
    if surface.optics.w > 0.0 {
        let c = p.material.base_color.rgb;
        let fallback = smoothstep(0.008, 0.064, c.b - max(c.r, c.g))
            * (1.0 - smoothstep(0.19, 0.5, c.g));
        // Preserve thin cloud structure without whitening the whole ground.
        let cloud = layers.b * (0.24 + 0.36 * layers.b) * surface.earth.x;
        water = mix(fallback, layers.r, surface.earth.x) * (1.0 - cloud);
        p.material.base_color = vec4<f32>(mix(c, vec3<f32>(0.54,0.57,0.62),cloud),p.material.base_color.a);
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

// Both weights are camera-wide. Never feather detail around the cursor or
// let a previous close-up atlas form a bright/dark island while zooming out.
fn earth_weights(in: VertexOutput) -> vec2<f32> {
    if surface.optics.w <= 0.0 { return vec2<f32>(0.0, 1.0); }
#ifdef VERTEX_OUTPUT_INSTANCE_INDEX
    let eye = (get_local_from_world(in.instance_index) * vec4<f32>(view.world_position,1.0)).xyz;
    let distance = max(length(eye), 1.00001);
    let height = distance - 1.0;
    // Finish the transition before the camera light concentrates on the
    // ground. The same response applies to pending, offline and polar views.
    let horizontal = length(eye.xz);
    let cos_lat = horizontal / max(length(vec2<f32>(horizontal,eye.y / 0.9966472)),0.00001);
    let pixels = view.viewport.w * abs(view.clip_from_view[1].y) * 0.5;
    let zoom = log2(max(1.0, 6.2831853 * cos_lat * pixels / (256.0 * height)));
    let imagery = (1.0 - smoothstep(0.65, 1.4, height)) * max(
        smoothstep(4.0, 5.5, zoom), 1.0 - smoothstep(0.65, 1.1, height));
    let rect = surface.tile_rect;
    if rect.z <= 0.0 || rect.z >= 1.0 { return vec2<f32>(imagery, 1.0); }

    // Mirror grid()'s diagonal ray and Web Mercator bounds. Compare the
    // current footprint with the uploaded atlas, not the requested LOD.
    let half_angle = atan(length(view.viewport.zw) / (view.viewport.w * abs(view.clip_from_view[1].y)));
    let angle = min(half_angle, asin(1.0 / distance));
    let cap = asin(min(1.0, distance * sin(angle))) - angle;
    let lat = atan2(eye.y, rect.w * length(eye.xz));
    let tau = 6.2831853;
    let u = 0.5 + atan2(-eye.z, eye.x) / tau;
    let dx = abs(fract(u - rect.x - rect.z * 0.5 + 0.5) - 0.5);
    let span = asin(min(1.0, sin(cap) / max(0.00001, cos(lat)))) / tau;
    let north = 0.5 - asinh(tan(min(1.48442223, lat + cap))) / tau;
    let south = 0.5 - asinh(tan(max(-1.48442223, lat - cap))) / tau;
    // A Mercator limit cannot be extended by another tile.
    let top = select(north - rect.y, 1.0, rect.y <= 0.0);
    let bottom = select(rect.y + rect.z - south, 1.0, rect.y + rect.z >= 1.0);
    let margin = min(rect.z * 0.5 - dx - span, min(top, bottom));
    let coverage = smoothstep(-0.008, 0.008, margin / rect.z);
    return vec2<f32>(imagery, coverage);
#else
    return vec2<f32>(0.0, 1.0);
#endif
}

@fragment
fn fragment(in: VertexOutput, @builtin(front_facing) is_front: bool) -> FragmentOutput {
    var pbr = pbr_input_from_standard_material(in, is_front);
    pbr.material.base_color = alpha_discard(pbr.material, pbr.material.base_color);
    var out: FragmentOutput;
    if (pbr.material.flags & STANDARD_MATERIAL_FLAGS_UNLIT_BIT) != 0u {
        out.color = pbr.material.base_color;
    } else {
        let weights = earth_weights(in);
        let imagery = weights.x;
        var layers = vec3<f32>(0.0);
        var transmission = 1.0;
#ifdef VERTEX_UVS_A
        if surface.tile_rect.z > 0.0 || surface.detail.x > 0.0 || surface.earth.x > 0.0 || surface.rings.w > 0.0 {
            let n = globe_normal(in.uv);
            let uv = geographic_uv(n);
            if imagery < 1.0 && surface.earth.x > 0.0 { layers = earth_layers(uv); }
            if surface.detail.x > 0.0 {
                let coord = cloud_uv(uv + vec2<f32>(surface.detail.y,0.0), n.y);
                var color = textureSampleLevel(detail_map, detail_sampler, coord, 0.0).rgb;
                color = ice_clouds(color,n.y,dot(pbr.N,pbr.V));
                if surface.detail.z > 0.0 {
                    color = max(vec3<f32>(0.0), (color - 0.42) * surface.detail.z + 0.42);
                }
                pbr.material.base_color = vec4<f32>(mix(pbr.material.base_color.rgb, color, surface.detail.x),pbr.material.base_color.a);
            }
            let rect = surface.tile_rect;
            if rect.z > 0.0 && weights.y > 0.0 {
                // Geodetic latitude from the parametric latitude of the oblate mesh.
                let lat = atan2(n.y, rect.w * length(n.xz));
                let my = 0.5 - asinh(tan(clamp(lat,-1.56,1.56))) / 6.2831853;
                let xy = vec2<f32>(fract(uv.x - rect.x), my - rect.y) / rect.z;
                if my >= 0.0 && my <= 1.0 && all(xy >= vec2<f32>(0.0)) && all(xy <= vec2<f32>(1.0)) {
                    let tile = textureSampleLevel(tile_map,tile_sampler,xy,0.0);
                    let edge = min(xy, 1.0 - xy);
                    let weight = weights.y * tile.a * select(smoothstep(0.0,0.008,min(edge.x,edge.y)),1.0,rect.z >= 1.0);
                    pbr.material.base_color = vec4<f32>(mix(pbr.material.base_color.rgb,tile.rgb,weight),pbr.material.base_color.a);
                }
            }
            if surface.rings.w > 0.0 { transmission = ring_shadow(n); }
        }
#endif
        // Save the actual composite before clouds, specular, night emission
        // and camera fill. The near path keeps the standard output transform.
        let ground = pbr.material.base_color;
        if imagery >= 1.0 {
            out.color = main_pass_post_lighting_processing(pbr, ground);
            return out;
        }
        pbr = planetary_material(pbr, layers);
        var incident = solar_direction;
        incident.radiometry.y *= transmission;
        let lit = solar_lighting::corrected_lighting(pbr, incident);
        var rgb = lit.rgb;
        // Camera fill is calibrated at the planet center. Its inverse-square
        // gain can saturate a nearby surface. Bound excess illumination by
        // albedo while preserving shadow contrast and specular headroom.
        if surface.optics.w > 0.0 && imagery > 0.0 {
            let base = pbr.material.base_color.rgb;
            let peak = max(rgb.r, max(rgb.g, rgb.b));
            let albedo = max(base.r, max(base.g, base.b));
            let knee = 0.055 + 1.15 * albedo;
            let excess = max(peak - knee, 0.0);
            let shoulder = 0.045 + 0.20 * albedo;
            let bounded = knee + shoulder * (1.0 - shoulder / (shoulder + excess));
            let safe = rgb / max(peak, 0.0001) * min(peak, bounded);
            rgb = mix(rgb, safe, smoothstep(0.0, 0.25, imagery));
        }
        if surface.earth.x > 0.0 && solar_direction.radiometry.x > 0.0 {
            let night = 1.0 - smoothstep(-0.16, 0.035, dot(pbr.N, solar_direction.direction.xyz));
            let lights = layers.g * layers.g * night * surface.earth.x * (1.0 - 0.87 * layers.b);
            rgb += vec3<f32>(1.0,0.62,0.25) * lights;
        }
        let shaded = inspection_fill(pbr, atmospheric_light(pbr, rgb), solar_direction.radiometry.w);
        out.color = vec4<f32>(mix(shaded, ground.rgb, imagery), lit.a);
    }
    out.color = main_pass_post_lighting_processing(pbr, out.color);
    return out;
}
