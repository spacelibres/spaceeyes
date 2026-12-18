#import bevy_pbr::mesh_view_bindings::view
@group(#{MATERIAL_BIND_GROUP}) @binding(0) var sky: texture_2d<f32>;
@group(#{MATERIAL_BIND_GROUP}) @binding(1) var sky_sampler: sampler;
@group(#{MATERIAL_BIND_GROUP}) @binding(2) var<uniform> intensity:vec4<f32>;
@group(#{MATERIAL_BIND_GROUP}) @binding(3) var<uniform> colors:array<vec4<f32>,2>;
@group(#{MATERIAL_BIND_GROUP}) @binding(4) var<uniform> sampling:vec4<f32>;
struct Out {@builtin(position) position:vec4<f32>, @location(0) uv:vec2<f32>, @location(1) sky_dir:vec3<f32>}
@vertex fn vertex(@location(0) position:vec3<f32>, @location(2) uv:vec2<f32>)->Out {
 var o:Out;
 let direction=(view.view_from_world*vec4<f32>(position,0.0)).xyz;
 o.position=view.clip_from_view*vec4<f32>(direction,0.0);
 o.position.z=0.0;
 o.uv=uv;
 o.sky_dir=position;
 return o;
}
@fragment fn fragment(o:Out)->@location(0) vec4<f32> {
 let radiance=textureSample(sky,sky_sampler,sampling.xy+o.uv*sampling.zw).rgb;
 let light=max(radiance-vec3<f32>(intensity.y),vec3<f32>(0.0))*intensity.x;
 // Continuous across tile boundaries and LOD fades. Leave bright features intact.
 let d=normalize(o.sky_dir);
 let band=1.0-smoothstep(0.0,0.85,abs(dot(d,normalize(vec3<f32>(0.44,0.81,-0.39)))));
 let floor_color=colors[0].rgb*(0.58+0.52*band)+colors[1].rgb*(0.003+0.022*band*band);
 let dark=1.0-smoothstep(0.0,0.18,max(light.r,max(light.g,light.b)));
 return vec4<f32>(light+floor_color*dark,intensity.z);
}
