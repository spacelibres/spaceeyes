#import bevy_pbr::forward_io::Vertex
#import bevy_pbr::mesh_functions::get_world_from_local
#import bevy_pbr::mesh_view_bindings::{globals,view}
@group(#{MATERIAL_BIND_GROUP}) @binding(0) var<uniform> parameters:vec4<f32>;

struct Settings { data:array<vec4<f32>,19>, }
struct Profile { data:array<vec4<f32>,64>, }
@group(#{MATERIAL_BIND_GROUP}) @binding(1) var<uniform> settings:Settings;
@group(#{MATERIAL_BIND_GROUP}) @binding(2) var<uniform> profile:Profile;
fn param(i:u32)->f32{return settings.data[min(i/4u,18u)][i%4u];}
fn rgb(i:u32)->vec3<f32>{let c=u32(param(i));return vec3<f32>(f32((c>>16u)&255u),f32((c>>8u)&255u),f32(c&255u))/255.0;}
fn tuned_wind(r:f32)->vec2<f32>{if(profile.data[0].z<0.5){return solar_wind_state(r);}let x=clamp(log(r)/log(12.0)*63.0,0.0,63.0);let a=u32(floor(x));let b=min(a+1u,63u);return mix(profile.data[a].xy,profile.data[b].xy,fract(x));}
struct Out {
 @builtin(position) clip:vec4<f32>,
 @location(0) p:vec3<f32>,
 @location(1) @interpolate(flat) eye:vec3<f32>,
 @location(2) @interpolate(flat) center_radius:vec4<f32>,
}
fn hash(p:vec3<f32>)->f32 {
 var q=fract(p*0.1031);q+=dot(q,q.yzx+33.33);
 return fract((q.x+q.y)*q.z);
}
fn noise(p:vec3<f32>)->f32 {
 let i=floor(p); let f=fract(p); let u=f*f*(3.0-2.0*f);
 return mix(mix(mix(hash(i),hash(i+vec3<f32>(1,0,0)),u.x),mix(hash(i+vec3<f32>(0,1,0)),hash(i+vec3<f32>(1,1,0)),u.x),u.y),mix(mix(hash(i+vec3<f32>(0,0,1)),hash(i+vec3<f32>(1,0,1)),u.x),mix(hash(i+vec3<f32>(0,1,1)),hash(i+vec3<f32>(1,1,1)),u.x),u.y),u.z);
}
@vertex fn vertex(v:Vertex)->Out {
 let model=get_world_from_local(v.instance_index);
 let center=model[3].xyz;
 // Match PROXY_BOUND in stellar_render.rs. Use this frame's uniform for
 // both rasterization and integration, independent of transform propagation.
 let outer=select(param(13u),param(75u),param(72u)>0.5);
 let radius=length(model[0].xyz)/12.0;
 let offset=(model*vec4<f32>(v.position*(outer/12.0),0.0)).xyz;
 let world=vec4<f32>(center+offset,1.0);
 var o:Out; o.clip=view.clip_from_world*world;
 o.p=offset/radius; o.eye=(view.world_position-center)/radius;
 o.center_radius=vec4<f32>(center,radius);
 return o;
}
struct PlasmaOutput {
 @location(0) color:vec4<f32>,
 @builtin(frag_depth) depth:f32,
}
@fragment fn fragment(v:Out)->PlasmaOutput {
 let ray=normalize(v.p-v.eye);
 let observation=param(72u)>0.5;
 let outer=select(param(13u),param(75u),observation);
 let b=dot(v.eye,ray); let c=dot(v.eye,v.eye)-outer*outer;
 let h=sqrt(max(b*b-c,0.0));
 let start=max(-b-h,0.0); var end=-b+h;
 // Integrate the foreground corona, stopping at the opaque solar surface.
 // The rasterized back shell is only a proxy, never the depth of the volume.
 let surface_discriminant=b*b-dot(v.eye,v.eye)+1.0;
 if(surface_discriminant>=0.0 && param(0u)>0.5) {
  let surface_hit=-b-sqrt(surface_discriminant);
  if(surface_hit>=0.0) { end=min(end,surface_hit); }
 }
 if(end<=start) {discard;}
 var out:PlasmaOutput;
 out.depth=1.0;
 if(start>0.000001){
  let entry_world=v.center_radius.xyz+(v.eye+ray*start)*v.center_radius.w;
  let clip=view.clip_from_world*vec4<f32>(entry_world,1.0);
  if(clip.w>0.0){out.depth=clamp(clip.z/clip.w,0.0,1.0);}
 }
 // The thin corona keeps its own physical intersection as the wind proxy expands.
 var halo=vec4<f32>(0.0);
 if(observation){
  let impact=length(cross(v.eye,ray));
  if(impact<param(71u) && param(73u)>0.0){
   let chord=sqrt(max(0.0,param(71u)*param(71u)-impact*impact));
   let front=max(-b-chord,0.0);
   let back=min(end,-b+chord);
   let middle=v.eye+ray*((front+back)*0.5);
   let shell=exp(-max(impact-1.0,0.0)/0.035);
   let wisp=0.65+0.35*noise(middle/max(length(middle),0.0001)*90.0+vec3<f32>(parameters.z*0.03,parameters.z*0.02,0.0));
   let alpha=clamp((back-front)*shell*wisp*param(73u)*parameters.x,0.0,0.7);
   halo=vec4<f32>(rgb(15u)*alpha,alpha);
  }
  if(param(74u)<=0.0){out.color=halo; return out;}
 }
 // Signed distance along the ray from closest approach. Anchor the grid
 // to the opaque surface on disc, or the tangent plane off disc. Zooming
 // clips the grid instead of stretching it between the eye and the proxy.
 let on_disc=surface_discriminant>=0.0 && param(0u)>0.5 && b<0.0;
 let anchor=-b-select(0.0,sqrt(max(surface_discriminant,0.0)),on_disc);
 let tangent=v.eye-ray*b;
 let impact2=dot(tangent,tangent);
 let limit=max(outer,param(13u));
 let half_span=sqrt(max(0.0,limit*limit-impact2));
 let span=max(0.00001,half_span+anchor+b);
 let samples=param(52u);
 let front_count=select(floor(samples*0.5),samples,on_disc);
 let back_count=max(1.0,samples-front_count);
 let first=clamp(floor(front_count*(1.0-sqrt(max(0.0,anchor-start)/span))),0.0,front_count);
 let last=select(front_count+ceil(back_count*sqrt(max(0.0,end-anchor)/span)),samples,on_disc);
 // Use a continuous, solar-space offset instead of a screen pixel hash.
 let offset=0.5*param(54u)*sin(dot(tangent,vec3<f32>(17.0,31.0,11.0)));

 // Physical transport uses Parker flight time. 3600 model seconds per visual second;
 // flowSpeed=0 freezes the visualization. This is explicitly time-compressed.
 let model_time=parameters.z*param(6u);
 let t=parameters.z;
 let plasma_gain=select(parameters.x,0.18*param(74u),observation);
 // Tangent rays cross both sides of the hot layer. Compensate their
 // long optical paths continuously, without changing Parker wind density.
 let flame_gain=param(24u)*select(1.0,mix(1.0,0.14,smoothstep(0.8,1.04,impact2)),observation);
 let wind_gain=select(parameters.x,select(0.09,0.24,parameters.w>=1.0)*parameters.y,observation)*param(9u);
 let flight_span=select(WIND_TRAVEL[63],profile.data[63].y,profile.data[0].z>0.5);
 var light=vec3<f32>(0.0);
 var transmission=1.0;
 // Hard per-fragment budget: 4..24 samples, at most four noise calls per sample.
 for(var j=i32(first);j<i32(min(last,samples));j=j+1) {
  if(transmission<param(53u)) {break;}
  let k=f32(j)-front_count;
  let inv=1.0/select(back_count,front_count,k<0.0);
  let u=k*inv;
  let w=(k+1.0)*inv;
  let cell_start=max(start,anchor+span*u*abs(u));
  let cell_end=min(end,anchor+span*w*abs(w));
  let step=cell_end-cell_start;
  if(step<=0.0){continue;}
  let jitter=0.5+select(offset,-offset,(j%2)==0);
  let p=v.eye+ray*mix(cell_start,cell_end,jitter);
  let r=length(p); let height=r-1.0;
  if(height>0.0 && r<param(13u)) {

   let dir=p/r;
   var flame=0.0;
   if(param(24u)>0.0 && height<param(25u)+param(26u)) {
    let warp=noise(dir*param(29u)+vec3<f32>(t*0.3,0,0));
    let stream=noise(dir*param(30u)+warp*param(33u)-vec3<f32>(0,height*param(35u)-t*param(34u),0));
    let reach=max(0.0001,param(25u)+param(26u)*warp*warp);
    flame=(1.0-smoothstep(reach*0.4,reach,height))*smoothstep(param(31u),param(32u),stream);
   }
   let base=param(27u)*exp(-height*param(28u));
   var wind=0.0;
   if(wind_gain>0.0){
    let physical=tuned_wind(r);
    let channels=smoothstep(param(18u),param(19u),noise(dir*param(17u)));
    // A 3D Cartesian material field pulled back along radial Parker characteristics.
    // At fixed material label, increasing time means increasing radius, in all directions.
    let phase=fract(physical.y/flight_span-select(model_time/flight_span,parameters.w-1.0,parameters.w>=1.0));
    let material_point=dir*(1.0+11.0*phase);
    let parcel_noise=noise(material_point*param(20u));
    let envelope=smoothstep(0.0,param(23u),phase)*(1.0-smoothstep(1.0-param(23u),1.0,phase));
    let knots=smoothstep(param(21u),param(22u),parcel_noise);
    let parcels=select(knots,0.16+0.84*knots,parameters.w>=1.0)*envelope;
    // Relative n_e squared emissivity, then an explicit power-law display enhancement.
    let relative_emission=physical.x*physical.x*pow(param(51u)/5.0,2.0);
    wind=channels*parcels*wind_gain*pow(relative_emission,param(10u))*(1.0-smoothstep(param(14u),param(13u),r));
   }
   let density=((flame*flame_gain+base)*plasma_gain+wind)*step*param(8u)*param(12u)*param(1u);
   let heat=clamp(flame*0.65+exp(-height*35.0)*0.5,0.0,1.0);
   // Front-to-back, premultiplied emission / display extinction.
   let alpha=1.0-exp(-density*param(11u));
   let emission=mix(rgb(15u),rgb(16u),heat);
   light+=transmission*emission*alpha;
   transmission*=1.0-alpha;
  }
 }
 out.color=vec4<f32>(light,1.0-transmission)+transmission*halo;
 return out;
}
