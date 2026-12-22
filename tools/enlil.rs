// NOAA SWPC ENLIL background CDF-1 schema 1.0. Reject layout changes.
// stdin: suball.nc; stdout: reference UNIX seconds (LE i64), run (LE u32), slice.
use std::io::{Read, Write};
fn main() {
    let mut src = vec![];
    std::io::stdin()
        .take(150_000_001)
        .read_to_end(&mut src)
        .unwrap();
    assert!((93462360..=150000000).contains(&src.len()));
    for (i, key) in [
        (0, "CDF\x01"),
        (92, "REFDATE_MJD"),
        (448, "model_run_id"),
        (692, "cal_min"),
        (716, "cal_range"),
        (1064, "x_coord"),
        (1296, "z_coord"),
        (1412, "time"),
        (2160, "dd13_3d"),
        (2196, "dd13_max"),
        (2220, "dd13_min"),
        (2388, "vv13_3d"),
        (2424, "vv13_max"),
        (2448, "vv13_min"),
    ] {
        assert!(src[i..].starts_with(key.as_bytes()));
    }
    let u = |i: usize| u32::from_be_bytes(src[i..i + 4].try_into().unwrap());
    let read = |i| f32::from_bits(u(i));
    for (i, t, len, offset) in [
        (1168, 5, 2048, 8436),
        (1404, 5, 720, 10724),
        (1516, 5, 676, 11444),
        (2380, 3, 31150080, 31162200),
        (2600, 3, 31150080, 62312280),
    ] {
        assert_eq!((u(i - 8), u(i - 4), u(i)), (t, len, offset));
    }
    assert_eq!((read(708), read(736)), (-32768., 65535.));
    assert_eq!(u(464), 5);
    let run = std::str::from_utf8(&src[468..473])
        .unwrap()
        .parse::<u32>()
        .unwrap();
    let unix = ((read(112) - 40587.) as i64) * 86400;
    let mut out = unix.to_le_bytes().to_vec();
    out.extend(run.to_le_bytes());
    let mut push = |x: f32| {
        assert!(x.is_finite());
        out.extend(x.to_le_bytes())
    };
    // Preserve original sample coordinates, time offsets, and physical units.
    for t in 0..169 {
        push(read(11444 + 4 * t));
    }
    for r in 0..32 {
        push(read(8436 + 4 * (8 + 16 * r)) / 1000.);
    }
    for a in 0..90 {
        push(read(10724 + 8 * a));
    }
    for t in 0..169 {
        for a in 0..90 {
            for r in 0..32 {
                let i = ((t * 180 + 2 * a) * 512 + 8 + 16 * r) * 2;
                let cal = |start: usize, min: f64, max: f64| {
                    let raw = i16::from_be_bytes(src[start + i..start + i + 2].try_into().unwrap());
                    (min + ((raw as f64 + 32768.) / 65535.) * (max - min)) as f32
                };
                push(cal(62312280, read(2464) as f64, read(2440) as f64) / 1000.);
                push(cal(31162200, read(2236) as f64, read(2212) as f64));
            }
        }
    }
    std::io::stdout().write_all(&out).unwrap();
}
