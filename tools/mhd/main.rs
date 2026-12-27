//! Offline Cartesian finite volumes. Length km, time s, density in proton masses/cm³,
//! B in sqrt(rho)*km/s, thermal pressure in rho*(km/s)^2. GLM scalar scaled by ch.
use std::{
    fs,
    io::{BufWriter, Write},
};
const G: f64 = 5. / 3.;
const B: f64 = 21.812; // nT to code units
const N: usize = 32;
const L: usize = N * N * N;
type U = [f64; 9]; // rho, momentum xyz, B xyz, total energy (including cleaning energy), psi/ch
fn dot(a: &[f64], b: &[f64]) -> f64 {
    a[0] * b[0] + a[1] * b[1] + a[2] * b[2]
}
fn state(n: f64, t: f64, v: [f64; 3], field: [f64; 3]) -> U {
    let mut u = [0.; 9];
    u[0] = n;
    for i in 0..3 {
        u[i + 1] = v[i] * n;
        u[i + 4] = field[i] * B;
    }
    u[7] = n * 0.0082544 * t / (G - 1.) + 0.5 * (n * dot(&v, &v) + dot(&u[4..], &u[4..]));
    u
}
fn pressure(u: &U) -> f64 {
    (G - 1.) * (u[7] - 0.5 * (u[8] * u[8] + dot(&u[1..], &u[1..]) / u[0] + dot(&u[4..], &u[4..])))
}
fn bound(u: &U) -> f64 {
    let p = pressure(u);
    assert!(
        u[0] > 0. && p > 0. && u.iter().all(|x| x.is_finite()),
        "invalid state {u:?}"
    );
    dot(&u[1..], &u[1..]).sqrt() / u[0] + ((G * p + dot(&u[4..], &u[4..])) / u[0]).sqrt()
}
fn flux(u: &U, a: usize, ch: f64) -> U {
    let mut f = [0.; 9];
    let v = u[1 + a] / u[0];
    let b = u[4 + a];
    let p = pressure(u) + 0.5 * dot(&u[4..], &u[4..]);
    f[0] = u[1 + a];
    for k in 1..4 {
        f[k] = v * u[k] - b * u[k + 3];
        f[k + 3] = v * u[k + 3] - b * u[k] / u[0];
    }
    f[1 + a] += p;
    f[4 + a] = ch * u[8];
    f[8] = ch * b;
    f[7] = ch * b * u[8] + (u[7] - 0.5 * u[8] * u[8] + p) * v - b * dot(&u[1..], &u[4..]) / u[0];
    f
}
fn face(l: &U, r: &U, a: usize, ch: f64, s: f64) -> U {
    let x = flux(l, a, ch);
    let y = flux(r, a, ch);
    std::array::from_fn(|k| 0.5 * (x[k] + y[k] - ch.max(s) * (r[k] - l[k])))
}
fn pos(i: usize, h: f64) -> [f64; 3] {
    [
        (i % N) as f64 - 19.5,
        ((i / N) % N) as f64 - 15.5,
        (i / N / N) as f64 - 15.5,
    ]
    .map(|x| x * h)
}
fn earth_input() -> Vec<U> {
    let mut rows = vec![];
    for (i, line) in include_str!("solar1.csv").lines().enumerate() {
        let v: Vec<f64> = line.split(',').map(|x| x.parse().unwrap()).collect();
        assert_eq!(v.len(), 9);
        assert_eq!(v[0], 1797836220. + 60. * i as f64);
        assert!(v[1] > 0. && v[1] < 100. && v[2] > 0. && v[2] < 1e7 && v[3] < 0. && v[3] > -2000.);
        let u = state(v[1], v[2], [v[3], v[4], v[5]], [v[6], v[7], v[8]]);
        bound(&u);
        rows.push(u);
    }
    assert_eq!(rows.len(), 91);
    rows
}
fn main() {
    let earth = match std::env::args().nth(1).as_deref() {
        Some("earth") => true,
        Some("mars") => false,
        _ => panic!("earth | mars"),
    };
    let wind = if earth {
        earth_input()
    } else {
        vec![state(15., 60000., [-300., 0., 0.], [3.5, 5.3, -0.8])]
    };
    let (h, re, inner, cadence, warm) = if earth {
        (1.5, 6371.2, 5., 120., 1800.)
    } else {
        (0.25, 3390., 1., 4., 100.)
    };
    let mut grid = vec![wind[0]; L];
    let mut background = vec![[0.; 9]; L];
    let mut solid = vec![false; L];
    for (i, u) in grid.iter_mut().enumerate() {
        let p = pos(i, h);
        let r = dot(&p, &p).sqrt();
        solid[i] = r < inner;
        if earth {
            // Aligned IGRF14 axial dipole, softened inside fixed inner boundary.
            let d = -29350. / r.max(inner).powi(3);
            let field = std::array::from_fn(|k| {
                d * (3. * p[k] * p[2] / (r * r) - if k == 2 { 1. } else { 0. })
            });
            background[i] = state(wind[0][0], 82131., [0.; 3], field);
            if solid[i] {
                *u = background[i];
            } else {
                for k in 0..3 {
                    let b = field[k] * B;
                    u[7] += b * (u[4 + k] + 0.5 * b);
                    u[4 + k] += b;
                }
            }
        }
    }
    let mut recoveries = 0usize;
    let mut steps = 0usize;
    let mut next = grid.clone();
    let mut speeds = vec![0.; L];
    let mut t = 0.;
    let mut out =
        BufWriter::new(fs::File::create(if earth { "earth.mhd" } else { "mars.mhd" }).unwrap());
    for frame in 0..=30 {
        let end = warm + cadence * frame as f64;
        while t < end {
            let input = wind[if earth { (t / 60.) as usize } else { 0 }];
            let mut ch = bound(&input);
            for (s, u) in speeds.iter_mut().zip(&grid) {
                *s = bound(u);
                ch = ch.max(*s);
            }
            let dt = (0.28 * h * re / ch).min(end - t).min(60. - t % 60.);
            let lambda = dt / (h * re);
            next.copy_from_slice(&grid);
            for (i, u) in grid.iter().enumerate() {
                for (a, stride) in [1, N, N * N].into_iter().enumerate() {
                    let k = i / stride % N;
                    if k == 0 {
                        let mut f = flux(u, a, ch);
                        if earth {
                            let eq = flux(&background[i], a, ch);
                            for c in 0..9 {
                                f[c] -= eq[c];
                            }
                        }
                        for c in 0..9 {
                            next[i][c] += lambda * f[c];
                        }
                    }
                    if k == N - 1 {
                        let mut f = if a == 0 {
                            let mut inflow = input;
                            if earth {
                                for c in 4..7 {
                                    let b = background[i][c];
                                    inflow[7] += b * (input[c] + 0.5 * b);
                                    inflow[c] += b;
                                }
                            }
                            face(u, &inflow, a, ch, ch)
                        } else {
                            flux(u, a, ch)
                        };
                        for c in 0..9 {
                            if earth {
                                f[c] -= flux(&background[i], a, ch)[c];
                            }
                            next[i][c] -= lambda * f[c];
                        }
                        continue;
                    }
                    let j = i + stride;
                    if solid[i] && solid[j] {
                        continue;
                    }
                    let mut left = *u;
                    let mut right = grid[j];
                    if !earth && solid[i] != solid[j] {
                        let mut ghost = if solid[i] { right } else { left };
                        ghost[1 + a] *= -1.;
                        ghost[4 + a] *= -1.;
                        if solid[i] {
                            left = ghost;
                        } else {
                            right = ghost;
                        }
                    }
                    let mut f = face(&left, &right, a, ch, speeds[i].max(speeds[j]));
                    if earth {
                        let eq = face(&background[i], &background[j], a, ch, ch);
                        for k in 0..9 {
                            f[k] -= eq[k];
                        }
                    }
                    for c in 0..9 {
                        let d = lambda * f[c];
                        next[i][c] -= d;
                        next[j][c] += d;
                    }
                }
            }
            for i in 0..L {
                if solid[i] {
                    next[i] = grid[i];
                } else {
                    let old = next[i][8];
                    next[i][8] *= (-lambda * ch / 0.18).exp();
                    next[i][7] -= 0.5 * (old * old - next[i][8].powi(2));
                }
            }
            // Pressure recovery in magnetically dominated cells: adiabatic compression.
            for (prev, u) in grid.iter().zip(&mut next) {
                if pressure(u) <= 0. {
                    let p = pressure(prev) * (u[0] / prev[0]).powf(G);
                    u[7] += (p - pressure(u)) / (G - 1.);
                    recoveries += 1;
                }
            }
            steps += L;
            std::mem::swap(&mut grid, &mut next);
            t += dt;
        }
        // 16^3 samples of the 32^3 solution. Save xyz velocity and B in km/s and nT.
        let mut div = 0.;
        let mut norm = 0.;
        for (i, u) in grid.iter().enumerate() {
            if solid[i] {
                continue;
            }
            bound(u);
            if [1, N, N * N]
                .iter()
                .all(|s| i / s % N > 0 && i / s % N < N - 1 && !solid[i - s] && !solid[i + s])
            {
                let mut d = 0.;
                for (a, s) in [1, N, N * N].into_iter().enumerate() {
                    d += 0.5 * (grid[i + s][4 + a] - grid[i - s][4 + a]);
                }
                div += d * d;
                norm += dot(&u[4..], &u[4..]);
            }
        }
        for z in (0..N).step_by(2) {
            for y in (0..N).step_by(2) {
                for x in (0..N).step_by(2) {
                    let i = x + N * (y + z * N);
                    let u = grid[i];
                    for k in 1..=6 {
                        let value = if solid[i] {
                            0.
                        } else if k <= 3 {
                            u[k] / u[0]
                        } else {
                            u[k] / B
                        };
                        out.write_all(&(value as f32).to_le_bytes()).unwrap();
                    }
                }
            }
        }
        let u = grid[4 + N * (16 + 16 * N)];
        println!(
            "{t} div_rms={} tail_Bz={} vx={}",
            (div / norm).sqrt(),
            u[6] / B,
            u[1] / u[0]
        );
    }
    println!("{recoveries} / {steps}");
    out.flush().unwrap();
}

#[test]
fn observations_and_flux() {
    let rows = earth_input();
    assert_eq!(rows.len(), 91);
    for u in rows {
        for axis in 0..3 {
            let f = flux(&u, axis, bound(&u));
            assert_eq!(face(&u, &u, axis, bound(&u), bound(&u)), f);
            assert_eq!(f[0], u[1 + axis]);
            assert_eq!(f[4 + axis], 0.);
        }
    }
}
#[test]
fn mars_pressure_and_wall() {
    let u = state(15., 60000., [-300., 0., 0.], [3.5, 5.3, -0.8]);
    assert!((pressure(&u) - 15. * 60000. * 0.0082544).abs() < 1e-8);
    let mut ghost = u;
    ghost[1] *= -1.;
    ghost[4] *= -1.;
    let f = face(&u, &ghost, 0, bound(&u), bound(&u));
    assert_eq!(f[0], 0.);
    assert_eq!(f[7], 0.);
}
