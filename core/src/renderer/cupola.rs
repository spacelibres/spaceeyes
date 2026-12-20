//! ISS Cupola visual reference: https://www.nasa.gov/international-space-station/cupola/
//! Local -Y is nadir. The six sloped facets face outward from the eye.
//! Proportions and cabin lighting are illustrative, not surveyed flight hardware.
use super::{DisplaySettings, OrbitView};
use bevy::{asset::RenderAssetUsages, mesh::PrimitiveTopology, prelude::*};
use std::f32::consts::{FRAC_PI_3, TAU};

#[derive(Component)]
pub(super) struct Cabin(bool);

pub(super) fn sync(
    mut commands: Commands,
    orbit: Res<OrbitView>,
    settings: Res<DisplaySettings>,
    server: Res<AssetServer>,
    mut meshes: ResMut<Assets<Mesh>>,
    mut materials: ResMut<Assets<StandardMaterial>>,
    mut cabins: Query<(Entity, &mut Transform, &Cabin)>,
) {
    if !orbit.cupola {
        for (entity, _, _) in &mut cabins {
            commands.entity(entity).despawn();
        }
        return;
    }
    // Scale around the eye so the interior clears the ISS exterior clipping
    // plane. The angular geometry stays fixed regardless of scene units.
    let pose = Transform::from_rotation(orbit.frame)
        .with_scale(Vec3::splat((0.7 * settings.units_per_km) as f32));
    if let Ok((entity, mut current, cabin)) = cabins.single_mut() {
        if cabin.0 == orbit.panorama {
            *current = pose;
            return;
        }
        commands.entity(entity).despawn();
    }
    let cabin = commands
        .spawn((
            Cabin(orbit.panorama),
            pose,
            Mesh3d(meshes.add(build())),
            MeshMaterial3d(materials.add(StandardMaterial {
                unlit: true,
                cull_mode: None,
                ..default()
            })),
            bevy::light::NotShadowCaster,
        ))
        .id();
    // Separate opaque surfaces keep the underlying geometry visible during
    // loading. A failed request never replaces the cabin with a placeholder.
    commands
        .entity(cabin)
        .insert(PendingPhoto(server.load(if orbit.panorama {
            "cupola-local.webp"
        } else {
            "cupola-iss042e099123.jpg"
        })));
}

#[derive(Component)]
pub(super) struct PendingPhoto(Handle<Image>);

pub(super) fn install_photo(
    mut commands: Commands,
    server: Res<AssetServer>,
    pending: Query<(Entity, &PendingPhoto, &Cabin)>,
    mut meshes: ResMut<Assets<Mesh>>,
    mut materials: ResMut<Assets<StandardMaterial>>,
) {
    for (parent, photo, cabin) in &pending {
        if cabin.0 && server.is_loaded_with_dependencies(photo.0.id()) {
            // Swap the opaque shell atomically. Transparent pixels must see
            // the simulation directly, including during changes of viewpoint.
            commands
                .entity(parent)
                .insert((
                    Aperture(photo.0.clone()),
                    Mesh3d(meshes.add(panorama_mesh())),
                    MeshMaterial3d(materials.add(StandardMaterial {
                        base_color_texture: Some(photo.0.clone()),
                        alpha_mode: AlphaMode::Mask(0.5),
                        unlit: true,
                        cull_mode: None,
                        ..default()
                    })),
                ))
                .remove::<PendingPhoto>();
            continue;
        }
        if server.is_loaded_with_dependencies(photo.0.id()) {
            commands.spawn((
                ChildOf(parent),
                Mesh3d(meshes.add(photo_mesh())),
                MeshMaterial3d(materials.add(StandardMaterial {
                    base_color_texture: Some(photo.0.clone()),
                    unlit: true,
                    cull_mode: None,
                    ..default()
                })),
                bevy::light::NotShadowCaster,
            ));
        } else if !matches!(
            server.load_state(photo.0.id()),
            bevy::asset::LoadState::Failed(_)
        ) {
            continue;
        }
        commands.entity(parent).remove::<PendingPhoto>();
    }
}

#[derive(Component)]
pub(super) struct Aperture(Handle<Image>);

pub(super) type CabinView<'w, 's> = (
    Query<'w, 's, (&'static GlobalTransform, Option<&'static Aperture>), With<Cabin>>,
    Res<'w, Assets<Image>>,
);

fn panorama_rotation() -> Quat {
    Quat::from_rotation_x(-std::f32::consts::PI * (1. - 230. / 700.))
        * Quat::from_rotation_y(TAU * (660. / 1400. - 0.5))
}

fn panorama_uv(direction: Vec3) -> Vec2 {
    let p = panorama_rotation().inverse() * direction;
    Vec2::new(
        ((-p.x).atan2(p.z) / TAU).rem_euclid(1.),
        p.y.clamp(-1., 1.).acos() / std::f32::consts::PI,
    )
}

// ESA BR-250, Cupola: 80 cm circular pane and six trapezoidal panes.
// Radii of the rebates are visual estimates from ISS042E099123.
const NADIR_RADIUS: f32 = 0.4;
const CORNER_STEPS: usize = 12;
const RIM_POINTS: usize = 4 * (CORNER_STEPS + 1);

#[derive(Clone, Copy)]
struct Rim {
    width: f32,
    low: f32,
    high: f32,
    depth: f32,
    radius: f32,
}

const INNER: Rim = Rim::new(0.778, 0.10, 0.87, -0.045, 0.063);
const FACE: Rim = Rim::new(0.855, 0.066, 0.91, 0.012, 0.093);

impl Rim {
    const fn new(width: f32, low: f32, high: f32, depth: f32, radius: f32) -> Self {
        Self {
            width,
            low,
            high,
            depth,
            radius,
        }
    }

    // Work in metres on the inclined pane, so the sloping sides and the
    // horizontal edges meet each fillet tangentially.
    fn profile(self) -> (f32, f32, f32, f32) {
        let length = 0.8_f32.hypot(0.47);
        let half = self.width * 0.47 / 3f32.sqrt();
        (self.low * length, self.high * length, half, half / length)
    }

    fn outline(self, bottom: Vec3, x: Vec3, along: Vec3) -> [Vec3; RIM_POINTS] {
        let (lo, hi, half, k) = self.profile();
        let base = bottom + x.cross(along) * self.depth;
        let angle = k.atan();
        let pi = std::f32::consts::PI;
        let angles = [
            pi + angle,
            1.5 * pi,
            2. * pi - angle,
            2.5 * pi,
            3. * pi + angle,
        ];
        std::array::from_fn(|i| {
            let j = i / (CORNER_STEPS + 1);
            let t = (i % (CORNER_STEPS + 1)) as f32 / CORNER_STEPS as f32;
            let y = if j < 2 {
                lo + self.radius
            } else {
                hi - self.radius
            };
            let cx = half + k * y - self.radius * k.hypot(1.);
            let (sin, cos) = (angles[j] + (angles[j + 1] - angles[j]) * t).sin_cos();
            base + x * (if j == 0 || j == 3 { -cx } else { cx })
                + (x * cos + along * sin) * self.radius
                + along * y
        })
    }

    fn admits(self, ray: Vec3, outward: f32, lateral: f32) -> bool {
        let slope = 0.47 / 0.8;
        let denom = outward - slope * ray.y;
        if denom <= 0. {
            return false;
        }
        let offset = Vec2::new(-0.8, 0.47).normalize() * self.depth;
        let t = (0.47 + offset.x + slope * (0.61 - offset.y)) / denom;
        let y = (t * ray.y + 0.61 - offset.y) * slope.hypot(1.);
        let (lo, hi, half, k) = self.profile();
        let x = lateral * t;
        if y <= lo || y >= hi || x >= half + k * y {
            return false;
        }
        let cy = y.clamp(lo + self.radius, hi - self.radius);
        let cx = half + k * cy - self.radius * k.hypot(1.);
        let delta = Vec2::new(x - cx, y - cy);
        // Between the tangency points the straight edge test above suffices.
        delta.x <= 0.
            || (y < (lo + hi) * 0.5 && delta.y >= -k * delta.x)
            || (y >= (lo + hi) * 0.5 && delta.y <= -k * delta.x)
            || delta.length_squared() < self.radius * self.radius
    }
}

fn model_open(d: Vec3) -> bool {
    if d.y < 0. && d.xz().length() * 0.65 < -d.y * NADIR_RADIUS {
        return true;
    }
    let outward = (0..6)
        .map(|i| d.dot(Quat::from_rotation_y(i as f32 * FRAC_PI_3) * Vec3::NEG_Z))
        .fold(0_f32, f32::max);
    let lateral = (d.xz().length_squared() - outward * outward).max(0.).sqrt();
    INNER.admits(d, outward, lateral) && FACE.admits(d, outward, lateral)
}

pub(super) fn view<'a>(
    pose: &GlobalTransform,
    aperture: Option<&Aperture>,
    images: &'a Assets<Image>,
) -> impl Fn(Vec3) -> bool + use<'a> {
    let inverse = pose.rotation().inverse();
    let image = aperture.map(|a| images.get(&a.0));
    move |ray| {
        let local = inverse * ray.normalize_or_zero();
        match image {
            None => model_open(local),
            Some(None) => false,
            Some(Some(img)) => {
                let uv = panorama_uv(local);
                let p = (uv * img.size().as_vec2())
                    .as_uvec2()
                    .min(img.size() - UVec2::ONE);
                img.pixel_bytes(p.extend(0))
                    .is_ok_and(|rgba| rgba.get(3).is_some_and(|a| *a < 128))
            }
        }
    }
}

// Muninn 22.5s. Map the optical axis of the central window to nadir.
// The UV primitive uses +Z at the pole and +X at the longitude seam.
fn panorama_mesh() -> Mesh {
    let mut mesh = Sphere::new(1.).mesh().uv(192, 96);
    let rotation = panorama_rotation();
    for attribute in [Mesh::ATTRIBUTE_POSITION, Mesh::ATTRIBUTE_NORMAL] {
        if let Some(bevy::mesh::VertexAttributeValues::Float32x3(values)) =
            mesh.attribute_mut(attribute)
        {
            for v in values {
                *v = (rotation * Vec3::new(-v[1], v[2], v[0])).to_array();
            }
        }
    }
    mesh
}

#[derive(Default)]
struct Photo {
    points: Vec<[f32; 3]>,
    uv: Vec<[f32; 2]>,
    gain: Vec<[f32; 4]>,
}
impl Photo {
    // Pixel landmarks on a 640 x 426 reference of NASA Expedition 42, ISS042E099123.
    // Only hardware is sampled. None of the seven openings receives a polygon.
    fn patch(&mut self, vertices: [Vec3; 4], pixels: [[f32; 2]; 4], gain: f32) {
        for i in [0, 1, 2, 0, 2, 3] {
            self.points.push(vertices[i].to_array());
            self.uv.push([pixels[i][0] / 640., pixels[i][1] / 426.]);
            self.gain.push([gain, gain, gain, 1.]);
        }
    }
}

fn photo_mesh() -> Mesh {
    let mut photo = Photo::default();
    for side in 0..6 {
        let rot = Quat::from_rotation_y(side as f32 * FRAC_PI_3);
        let x = rot * Vec3::X;
        let out = rot * Vec3::NEG_Z;
        let up = Vec3::Y;
        let bottom = out * 0.47 - up * 0.61;
        let top = out * 0.94 + up * 0.19;
        let normal = x.cross((top - bottom).normalize());
        let pt = |u: f32, v: f32| {
            bottom.lerp(top, v) + x * (0.47 * (1. + v) * u / 3f32.sqrt()) + normal * 0.003
        };
        // Rotate the photo to align its narrow end with the nadir deck.
        let strips = if side % 2 == 0 {
            [
                [[585., 35.], [321., 80.], [362., 97.], [542., 66.]],
                [[321., 80.], [315., 230.], [351., 225.], [362., 97.]],
                [[315., 250.], [600., 246.], [571., 223.], [351., 228.]],
                [[600., 219.], [585., 35.], [542., 66.], [571., 219.]],
            ]
        } else {
            [
                [[323., 83.], [87., 27.], [118., 57.], [287., 95.]],
                [[87., 27.], [9., 246.], [41., 232.], [118., 57.]],
                [[579., 267.], [352., 251.], [358., 229.], [572., 230.]],
                [[315., 237.], [323., 83.], [287., 95.], [294., 230.]],
            ]
        };
        let outer = [pt(-1., 0.), pt(1., 0.), pt(1., 1.), pt(-1., 1.)];
        let inner = [
            pt(-0.887, 0.052),
            pt(0.887, 0.052),
            pt(0.887, 0.92),
            pt(-0.887, 0.92),
        ];
        for i in 0..4 {
            let j = (i + 1) % 4;
            photo.patch([outer[i], outer[j], inner[j], inner[i]], strips[i], 2.2);
        }
        // Photographed docking hardware, switches and the flight computer.
        let console = |u: f32, v: f32| out * 0.83 + x * u + up * v;
        let panel = |left, right, low, high| {
            [
                console(left, high),
                console(right, high),
                console(right, low),
                console(left, low),
            ]
        };
        let switches = [[337., 264.], [530., 275.], [508., 418.], [322., 417.]];
        let controls = [[18., 275.], [112., 278.], [80., 408.], [8., 401.]];
        let arm = [[470., 230.], [636., 221.], [635., 410.], [536., 393.]];
        photo.patch(
            panel(-0.205, 0.484, 0.28, 1.15),
            if side % 2 == 0 { switches } else { arm },
            1.35,
        );
        photo.patch(
            panel(-0.475, -0.205, 0.28, 1.15),
            if side % 2 == 0 { controls } else { switches },
            1.1,
        );
        if side == 1 {
            let screen = |u: f32, v: f32| out * 0.725 + x * u + up * v;
            photo.patch(
                [
                    screen(-0.28, 0.79),
                    screen(0.32, 0.79),
                    screen(0.32, 0.41),
                    screen(-0.28, 0.41),
                ],
                [[116., 183.], [279., 201.], [259., 299.], [103., 298.]],
                0.8,
            );
            photo.patch(
                [
                    screen(-0.28, 0.41),
                    screen(0.32, 0.41),
                    screen(0.32, 0.33) - out * 0.19,
                    screen(-0.28, 0.33) - out * 0.19,
                ],
                [[103., 299.], [259., 299.], [301., 365.], [83., 388.]],
                1.4,
            );
        }
        let roof = up * 1.20;
        let a = out * 0.94 + x * (0.94 / 3f32.sqrt());
        let b = out * 0.94 - x * (0.94 / 3f32.sqrt());
        photo.patch(
            [roof + a, roof + b, roof + b * 0.5, roof + a * 0.5],
            [[201., 1.], [488., 4.], [425., 52.], [272., 55.]],
            2.,
        );
        // Frame around the circular aperture. Preserve the beveled metal lip.
        for i in 0..24 {
            let edge = |j| pt(j as f32 / 12. - 1., 0.) + up * 0.002;
            let a = edge(i);
            let b = edge(i + 1);
            let ring = |v: Vec3| (v * Vec3::new(1., 0., 1.)).normalize() * 0.443 - up * 0.608;
            let uv = |j: f32| {
                let u = j / 24.;
                [
                    [199. + u * 273., 3. + u * 12.],
                    [226. + u * 217., 46. + u * 10.],
                ]
            };
            let [p, q] = uv(i as f32);
            let [r, s] = uv((i + 1) as f32);
            photo.patch([a, b, ring(b), ring(a)], [p, r, s, q], 1.8);
        }
    }
    // Inset equipment faces behind the hatch, from the same cabin photograph.
    for (col, pixels) in [
        [[18., 275.], [112., 278.], [80., 408.], [8., 401.]],
        [[337., 264.], [530., 275.], [508., 418.], [322., 417.]],
    ]
    .into_iter()
    .enumerate()
    {
        let p = Vec3::Y * 1.716 + Vec3::X * (col as f32 * 0.327 - 0.1635);
        let x = Vec3::X * 0.149;
        let z = Vec3::Z * 0.235;
        photo.patch([p - x - z, p + x - z, p + x + z, p - x + z], pixels, 1.8);
    }
    let mut mesh = Mesh::new(
        PrimitiveTopology::TriangleList,
        RenderAssetUsages::RENDER_WORLD,
    );
    mesh.insert_attribute(Mesh::ATTRIBUTE_POSITION, photo.points);
    mesh.insert_attribute(Mesh::ATTRIBUTE_UV_0, photo.uv);
    mesh.insert_attribute(Mesh::ATTRIBUTE_COLOR, photo.gain);
    mesh
}

#[derive(Default)]
struct Hull {
    indices: Vec<u32>,
    points: Vec<[f32; 3]>,
    colors: Vec<[f32; 4]>,
}
const SEAL: u32 = 0x111722;
const ALLOY: u32 = 0x8995a1;
const SHELL: u32 = 0x455465;
const LIGHT: u32 = 0xc8d2d4;
const BLUE: u32 = 0x2684bd;
const AMBER: u32 = 0xf6ab48;
impl Hull {
    fn vertex(&mut self, v: Vec3, ink: u32, level: f32) {
        let rgb = Color::srgb_u8((ink >> 16) as u8, (ink >> 8) as u8, ink as u8).to_linear();
        let gain = level * (0.74 - 0.19 * v.x - 0.17 * v.y).max(0.24);
        self.points.push(v.to_array());
        self.colors
            .push([rgb.red * gain, rgb.green * gain, rgb.blue * gain, 1.]);
    }
    fn quad(&mut self, p: [Vec3; 4], ink: u32, level: f32) {
        let start = self.points.len() as u32;
        for v in p {
            self.vertex(v, ink, level);
        }
        self.indices.extend([0, 1, 2, 0, 2, 3].map(|i| start + i));
    }
    fn band<const N: usize>(&mut self, a: [Vec3; N], b: [Vec3; N], ink: u32, level: f32) {
        for i in 0..N {
            let j = (i + 1) % N;
            self.quad([a[i], a[j], b[j], b[i]], ink, level);
        }
    }
    // Shared rings keep the curved hardware smooth without extra draw calls.
    fn tube(&mut self, a: Vec3, b: Vec3, r: f32, ink: u32) {
        let axis = (b - a).normalize();
        let u = axis.any_orthonormal_vector();
        let v = axis.cross(u);
        let start = self.points.len() as u32;
        let n = if r < 0.01 { 8 } else { 16 };
        let key = Vec3::new(-0.45, -0.72, 0.52);
        for i in 0..n {
            let (s, c) = (TAU * i as f32 / n as f32).sin_cos();
            let normal = u * c + v * s;
            let highlight = normal.dot(key).max(0.);
            let light = 0.28 + 0.65 * highlight + 0.85 * highlight.powi(10);
            self.vertex(a + normal * r, ink, light);
            self.vertex(b + normal * r, ink, light);
            let j = start + i * 2;
            let k = start + (i + 1) % n * 2;
            self.indices.extend([j, k, k + 1, j, k + 1, j + 1]);
            if i > 0 && i + 1 < n {
                self.indices.extend([start, k, j, start + 1, j + 1, k + 1]);
            }
        }
    }

    fn fastener(&mut self, p: Vec3, n: Vec3) {
        self.tube(p, p + n * 0.005, 0.009, SEAL);
        self.tube(p + n * 0.005, p + n * 0.008, 0.0065, LIGHT);
        self.tube(p + n * 0.008, p + n * 0.009, 0.003, SEAL);
    }

    fn loom(&mut self, a: Vec3, mid: Vec3, b: Vec3, r: f32, ink: u32) {
        let mut prev = a;
        for i in 1..=12 {
            let t = i as f32 / 12.;
            let next = a.lerp(mid, t).lerp(mid.lerp(b, t), t);
            let overlap = (next - prev).normalize() * r * 0.22;
            self.tube(prev - overlap, next + overlap, r, ink);
            if i == 4 || i == 9 {
                self.tube(prev, prev.lerp(next, 0.38), r * 1.34, LIGHT);
            }
            prev = next;
        }
    }

    fn window_id(&mut self, p: Vec3, x: Vec3, y: Vec3, n: Vec3, side: usize) {
        self.plate(p, x * 0.039, y * 0.014, n * 0.002, LIGHT);
        let face = p + n * 0.0025;
        // Stencilled W and window number, attached to the sill.
        for (i, tilt) in [-1., 1., -1., 1.].into_iter().enumerate() {
            let c = face + x * (i as f32 * 0.006 - 0.023);
            let stroke = y * 0.009 + x * tilt * 0.003;
            self.quad(
                [
                    c - stroke,
                    c + stroke,
                    c + stroke + x * 0.003,
                    c - stroke + x * 0.003,
                ],
                SEAL,
                1.,
            );
        }
        let glyph = [
            0b0000110, 0b1011011, 0b1001111, 0b1100110, 0b1101101, 0b1111101,
        ][side];
        for (i, (u, v)) in [
            (0., 1.),
            (1., 0.5),
            (1., -0.5),
            (0., -1.),
            (-1., -0.5),
            (-1., 0.5),
            (0., 0.),
        ]
        .into_iter()
        .enumerate()
        {
            if glyph & (1 << i) == 0 {
                continue;
            }
            let c = face + x * (0.016 + u * 0.006) + y * v * 0.009;
            let w = x * if u == 0. { 0.007 } else { 0.0015 };
            let h = y * if u == 0. { 0.0015 } else { 0.005 };
            self.quad([c - w - h, c + w - h, c + w + h, c - w + h], SEAL, 1.);
        }
    }
    fn plate(&mut self, p: Vec3, x: Vec3, y: Vec3, thickness: Vec3, ink: u32) {
        let back = [p - x - y, p + x - y, p + x + y, p - x + y];
        let front = back.map(|v| v + thickness);
        self.band(back, front, ink, 0.35);
        self.quad(front, ink, 1.);
    }
}

fn build() -> Mesh {
    let mut h = Hull::default();
    let up = Vec3::Y;
    for side in 0..6 {
        let rot = Quat::from_rotation_y(side as f32 * FRAC_PI_3);
        let out = rot * Vec3::NEG_Z;
        let x = rot * Vec3::X;
        let bottom = out * 0.47 - up * 0.61;
        let top = out * 0.94 + up * 0.19;
        let normal = x.cross((top - bottom).normalize());
        let point = |u: f32, v: f32| bottom.lerp(top, v) + x * (0.47 * (1. + v) * u / 3f32.sqrt());
        let along = (top - bottom).normalize();
        let mut edge = Rim::new(1., 0., 1., 0., 0.).outline(bottom, x, along);
        for (rim, ink, gain) in [
            (Rim::new(0.887, 0.052, 0.92, 0., 0.104), SEAL, 1.),
            (FACE, SHELL, 0.8),
            (Rim::new(0.835, 0.077, 0.90, 0.012, 0.084), LIGHT, 0.88),
            (Rim::new(0.815, 0.086, 0.89, -0.016, 0.076), SEAL, 0.85),
            (Rim::new(0.793, 0.094, 0.88, -0.017, 0.069), ALLOY, 0.62),
            (INNER, SEAL, 0.6),
        ] {
            let next = rim.outline(bottom, x, along);
            h.band(edge, next, ink, gain);
            edge = next;
        }
        for i in 0..10 {
            let t = (i as f32 + 0.5) / 10.;
            for p in [
                point(-0.93, t),
                point(0.93, t),
                point(1.7 * t - 0.85, 0.955),
            ] {
                h.fastener(p, normal);
            }
        }
        h.window_id(point(0., 0.029) + normal * 0.006, x, along, normal, side);
        let post = point(1., 0.);
        let end = point(1., 1.);
        h.tube(post, end, 0.024, SEAL);
        for offset in [-0.012, 0., 0.012] {
            let d = normal * 0.026 + x * offset;
            h.tube(
                post + d,
                end + d,
                0.006,
                if offset == 0. { ALLOY } else { SHELL },
            );
        }
        for v in [0.16, 0.49, 0.82] {
            let p = point(1., v);
            h.tube(p, p + (end - post) * 0.028, 0.034, LIGHT);
        }
        // Blue handholds on the mullions, with stand-offs and locking collars.
        let axis = (end - post).normalize();
        let inward = axis.cross(post.cross(axis)).normalize() * -1.;
        let across = axis.cross(inward);
        let mount = |t| post.lerp(end, t) + inward * 0.084;
        for t in [0.32, 0.66] {
            let p = post.lerp(end, t);
            h.plate(p, across * 0.031, axis * 0.037, inward * 0.044, SHELL);
            h.tube(p + inward * 0.044, mount(t), 0.021, ALLOY);
            h.tube(
                mount(t) - axis * 0.022,
                mount(t) + axis * 0.022,
                0.023,
                SEAL,
            );
            h.fastener(mount(t) + inward * 0.022, inward);
        }
        h.tube(mount(0.32), mount(0.66), 0.014, BLUE);
        for t in [0.35, 0.62] {
            h.tube(mount(t), mount(t + 0.01), 0.015, LIGHT);
        }
        let anchor = post + inward * 0.04;
        h.tube(post, anchor, 0.027, SHELL);
        h.tube(anchor, anchor + inward * 0.01, 0.021, ALLOY);
        h.fastener(anchor + inward * 0.01, inward);
        for sign in [-1., 1.] {
            let p = point(sign * 0.52, 0.023) + normal * 0.007;
            h.plate(p, x * 0.036, along * 0.017, normal * 0.011, SHELL);
            h.tube(
                p - x * 0.032 + normal * 0.012,
                p + x * 0.032 + normal * 0.012,
                0.008,
                ALLOY,
            );
            h.plate(
                p - x * 0.018 + normal * 0.02,
                x * 0.006,
                along * 0.007,
                normal * 0.002,
                AMBER,
            );
        }
        // Hexagonal deck to circular nadir window, including the stepped reveal.
        for i in 0..24 {
            let at = |j| {
                let u = j as f32 / 12. - 1.;
                point(u, 0.)
            };
            let mut a = at(i);
            let mut b = at(i + 1);
            let ray = |p: Vec3| (p + up * 0.61).normalize();
            let (ra, rb) = (ray(a), ray(b));
            for (r, y, color) in [
                (0.443, -0.61, SHELL),
                (0.43, -0.595, LIGHT),
                (0.414, -0.595, ALLOY),
                (0.408, -0.615, SEAL),
                (0.405, -0.62, SHELL),
                (NADIR_RADIUS, -0.65, SEAL),
            ] {
                let c = ra * r + up * y;
                let d = rb * r + up * y;
                h.quad([a, b, d, c], color, 1.);
                a = c;
                b = d;
            }
            if i % 3 == 0 {
                let p = ra * 0.422 - up * 0.595;
                h.fastener(p, up);
            }
        }
        // The upper equipment bay encloses the view when the observer looks back.
        let wall = top + up * 0.52;
        h.plate(
            wall,
            x * (0.94 / 3f32.sqrt()),
            up * 0.52,
            -out * 0.012,
            SHELL,
        );
        for i in [-1., 1.] {
            let p = wall + x * (0.263 * i) - out * 0.013;
            h.plate(p, x * 0.25, up * 0.43, -out * 0.04, ALLOY);
            let console = p - out * 0.041;
            h.plate(console, x * 0.218, up * 0.34, -out * 0.015, SEAL);
            for row in 0..6 {
                let v = console + up * (row as f32 * 0.104 - 0.26) - out * 0.016;
                h.plate(v, x * 0.19, up * 0.045, -out * 0.01, SHELL);
                for col in 0..4 {
                    let switch = v + x * (col as f32 * 0.09 - 0.135) - out * 0.012;
                    h.plate(
                        switch,
                        x * 0.026,
                        up * 0.015,
                        -out * 0.012,
                        if (col + row + side) % 9 == 0 {
                            AMBER
                        } else {
                            SEAL
                        },
                    );
                    h.plate(
                        switch + up * 0.025,
                        x * 0.018,
                        up * 0.003,
                        -out * 0.001,
                        LIGHT,
                    );
                }
            }
        }
        // Route harnesses against the racks. Each run terminates in two
        // sockets, with different paths around the computer and vent banks.
        let rack = |u: f32, v: f32| out * 0.827 + x * u + up * v;
        for j in 0..2 {
            let shift = j as f32 * 0.025;
            let a = rack(-0.41 + shift, 0.94);
            let b = rack(0.37 + shift, 0.88 + 0.025 * side as f32);
            for p in [a, b] {
                h.tube(p, p - out * 0.038, 0.012, ALLOY);
                h.tube(p - out * 0.038, p - out * 0.052, 0.01, SEAL);
            }
            h.loom(
                a - out * 0.05,
                rack(-0.24, 1.29 + shift * 2.) - out * 0.14,
                b - out * 0.05,
                0.007,
                if j == 0 { 0xe0d5b9 } else { SEAL },
            );
        }
        if side == 1 {
            // Raised screen bezel, hinges and a tether at the camera workstation.
            let screen = rack(0.02, 0.60) - out * 0.095;
            h.plate(screen, x * 0.319, up * 0.21, -out * 0.005, SEAL);
            for dx in [-0.24, 0.24] {
                let p = screen + x * dx - up * 0.195 - out * 0.01;
                h.tube(p - x * 0.043, p + x * 0.043, 0.016, ALLOY);
            }
            h.loom(
                screen + x * 0.32,
                rack(0.48, 0.39) - out * 0.26,
                rack(0.42, 0.31),
                0.009,
                SEAL,
            );
        } else if side % 2 == 0 {
            let p = rack(0.17, 0.63);
            h.plate(p, x * 0.228, up * 0.153, -out * 0.025, ALLOY);
            h.plate(p - out * 0.026, x * 0.21, up * 0.125, -out * 0.003, SEAL);
            for i in -5..=5 {
                h.plate(
                    p + up * (0.021 * i as f32) - out * 0.03,
                    x * 0.20,
                    up * 0.006,
                    -out * 0.012,
                    SHELL,
                );
            }
            for dx in [-0.216, 0.216] {
                for dy in [-0.14, 0.14] {
                    h.fastener(p + x * dx + up * dy - out * 0.025, -out);
                }
            }
        } else {
            let p = rack(-0.24, 0.54);
            h.plate(p, x * 0.154, up * 0.21, -out * 0.04, SHELL);
            for row in 0..4 {
                let knob = p + up * (row as f32 * 0.093 - 0.14) - out * 0.04;
                h.tube(knob, knob - out * 0.032, 0.034, SEAL);
                h.plate(
                    knob - out * 0.033,
                    x * 0.006,
                    up * 0.027,
                    -out * 0.006,
                    ALLOY,
                );
                h.plate(
                    knob + x * 0.084,
                    x * 0.017,
                    up * 0.009,
                    -out * 0.006,
                    if row == side { AMBER } else { 0x68cd9a },
                );
            }
        }
        let bar = top + up * 0.015 - out * 0.10;
        for sign in [-1., 1.] {
            let p = bar + x * (sign * 0.30);
            h.tube(p + out * 0.10, p, 0.024, ALLOY);
        }
        h.tube(bar - x * 0.31, bar + x * 0.31, 0.019, BLUE);
        let roof = up * 1.23;
        let corner = out * 0.94 + x * (0.94 / 3f32.sqrt());
        let other = out * 0.94 - x * (0.94 / 3f32.sqrt());
        h.quad(
            [
                roof + corner,
                roof + other,
                roof + other * 0.5,
                roof + corner * 0.5,
            ],
            LIGHT,
            0.6,
        );
        // Recessed access hatch towards the station. A closed interior
        // bulkhead beyond the throat prevents any line of sight to the sky.
        for i in 0..16 {
            let radial = |j| other.lerp(corner, j as f32 / 16.) * 0.5;
            let (a, b) = (radial(i), radial(i + 1));
            let (ra, rb) = (a.normalize(), b.normalize());
            let (mut left, mut right) = (roof + a, roof + b);
            for (radius, height, ink, gain) in [
                (0.456, 1.17, ALLOY, 1.),
                (0.436, 1.155, LIGHT, 1.),
                (0.414, 1.155, SHELL, 0.8),
                (0.395, 1.17, SEAL, 0.9),
                (0.388, 1.22, LIGHT, 0.9),
                (0.388, 1.49, ALLOY, 0.7),
                (0.395, 1.52, SEAL, 1.),
                (0.40, 1.78, SHELL, 0.85),
                (0., 1.79, SEAL, 0.8),
            ] {
                let l = ra * radius + up * height;
                let r = rb * radius + up * height;
                h.quad([left, right, r, l], ink, gain);
                (left, right) = (l, r);
            }
            if i % 4 == 0 {
                h.fastener(ra * 0.426 + up * 1.155, -up);
            }
        }
        // Side latches and two opposed handles inside the hatch throat.
        let foot = out * 0.377 + up * 1.365;
        h.plate(foot, x * 0.057, up * 0.10, -out * 0.012, SHELL);
        for sign in [-1., 1.] {
            let pin = foot + up * sign * 0.072;
            h.tube(pin, pin - out * 0.054, 0.016, ALLOY);
            h.fastener(pin - out * 0.054, -out);
        }
        h.tube(
            foot - out * 0.05 - up * 0.072,
            foot - out * 0.05 + up * 0.072,
            0.013,
            if side % 3 == 0 { BLUE } else { ALLOY },
        );
        let latch = up * 1.185 + out * 0.46;
        h.plate(latch, x * 0.05, out * 0.024, -up * 0.052, SHELL);
        h.tube(
            latch - x * 0.062 - up * 0.053,
            latch + x * 0.062 - up * 0.053,
            0.015,
            ALLOY,
        );
        h.tube(
            roof + corner * 0.5 - up * 0.025,
            roof + other * 0.5 - up * 0.025,
            0.03,
            ALLOY,
        );
    }
    let rack = up * 1.76;
    h.plate(rack, Vec3::X * 0.33, Vec3::Z * 0.25, -up * 0.04, ALLOY);
    for sign in [-1., 1.] {
        let rail = rack + Vec3::Z * 0.249 * sign - up * 0.057;
        h.tube(rail - Vec3::X * 0.28, rail + Vec3::X * 0.28, 0.016, LIGHT);
        for j in -3..=3 {
            let p = rack + Vec3::X * 0.324 * sign + Vec3::Z * (j as f32 * 0.055) - up * 0.04;
            h.fastener(p, -up);
        }
    }
    h.loom(
        rack - Vec3::X * 0.31 - up * 0.07,
        rack - Vec3::Z * 0.22 - up * 0.27,
        rack + Vec3::X * 0.31 - up * 0.07,
        0.011,
        0xd5cdc0,
    );
    let mut mesh = Mesh::new(
        PrimitiveTopology::TriangleList,
        RenderAssetUsages::RENDER_WORLD,
    );
    mesh.insert_indices(bevy::mesh::Indices::U32(h.indices));
    mesh.insert_attribute(Mesh::ATTRIBUTE_POSITION, h.points);
    mesh.insert_attribute(Mesh::ATTRIBUTE_COLOR, h.colors);
    mesh
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn aperture_projection_matches_mesh_and_rejects_cabin_walls() {
        assert!(!model_open(Vec3::Y));
        assert!(model_open(Vec3::NEG_Y));
        for i in 0..6 {
            let r = Quat::from_rotation_y(i as f32 * FRAC_PI_3);
            assert!(model_open(r * Vec3::new(0., -0.5, -1.)));
            assert!(!model_open(r * Vec3::new(0.57, -0.5, -1.)));
        }
        let mesh = panorama_mesh();
        for (index, point) in mesh
            .attribute(Mesh::ATTRIBUTE_POSITION)
            .unwrap()
            .as_float3()
            .unwrap()
            .iter()
            .enumerate()
        {
            let (x, y) = (index % 193, index / 193);
            if x > 0 && x < 192 && y > 0 && y < 96 {
                let uv = panorama_uv(Vec3::from(*point));
                assert!(uv.distance(Vec2::new(x as f32 / 192., y as f32 / 96.)) < 0.00001);
            }
        }
    }

    #[test]
    fn central_window_faces_earth_with_closed_panorama_seam() {
        let mesh = panorama_mesh();
        let points = mesh
            .attribute(Mesh::ATTRIBUTE_POSITION)
            .unwrap()
            .as_float3()
            .unwrap();
        for row in points.chunks_exact(193) {
            assert!(Vec3::from(row[0]).distance(row[192].into()) < 0.00001);
        }
        assert!(Vec3::from(points[32 * 193 + 91]).dot(Vec3::NEG_Y) > 0.999);
    }

    #[test]
    fn rounded_corners_block_markers_at_all_six_windows() {
        let along = Vec3::new(0., 0.8, -0.47).normalize();
        let base = Vec3::new(0., -0.61, -0.47) + Vec3::X.cross(along) * INNER.depth;
        let (lo, hi, half, k) = INNER.profile();
        for i in 0..6 {
            let rotation = Quat::from_rotation_y(i as f32 * FRAC_PI_3);
            for y in [lo + 0.004, hi - 0.004] {
                for sign in [-1., 1.] {
                    let ray = |inset| {
                        rotation * (base + along * y + Vec3::X * (sign * (half + k * y - inset)))
                    };
                    assert!(!model_open(ray(0.004)));
                    assert!(model_open(ray(0.11)));
                }
            }
        }
        assert!(model_open(Vec3::new(0.399, -0.65, 0.)));
        assert!(!model_open(Vec3::new(0.401, -0.65, 0.)));
    }

    #[test]
    fn seven_openings_and_enclosed_equipment_bay() {
        let mut mesh = build();
        let vertices = mesh.count_vertices();
        let indices = mesh.indices().unwrap().len();
        assert!(vertices < 120000);
        assert!(vertices * 28 + indices * 4 < 120000 * 28);
        assert_eq!(
            vertices,
            mesh.attribute(Mesh::ATTRIBUTE_COLOR).unwrap().len()
        );
        mesh.duplicate_vertices();
        let photograph = photo_mesh();
        assert_eq!(
            photograph.count_vertices(),
            photograph.attribute(Mesh::ATTRIBUTE_UV_0).unwrap().len()
        );
        let points = mesh
            .attribute(Mesh::ATTRIBUTE_POSITION)
            .unwrap()
            .as_float3()
            .unwrap();
        assert_eq!(points.len() % 3, 0);
        assert!(points.iter().all(|p| Vec3::from_array(*p).is_finite()));
        let hit = |ray: Vec3| {
            points
                .chunks_exact(3)
                .chain(
                    photograph
                        .attribute(Mesh::ATTRIBUTE_POSITION)
                        .unwrap()
                        .as_float3()
                        .unwrap()
                        .chunks_exact(3),
                )
                .any(|tri| {
                    let a = Vec3::from_array(tri[0]);
                    let b = Vec3::from_array(tri[1]);
                    let c = Vec3::from_array(tri[2]);
                    let n = (b - a).cross(c - a);
                    let t = n.dot(a) / n.dot(ray);
                    let p = t * ray;
                    t > 0.
                        && t.is_finite()
                        && [(a, b), (b, c), (c, a)]
                            .iter()
                            .all(|(x, y)| (*y - *x).cross(p - *x).dot(n) >= 0.)
                })
        };
        assert!(!hit(Vec3::NEG_Y));
        assert!(hit(Vec3::new(0.02, 1., 0.03)));
        for i in 0..6 {
            let rot = Quat::from_rotation_y(i as f32 * FRAC_PI_3);
            assert!(!hit(rot * Vec3::new(0., -0.5, -1.)));
            assert!(hit(rot * Vec3::new(0.1, 0.5, -1.)));
        }
    }
}
