// Specific NOAA SWPC ENLIL run 58674, CDF-1. Verify file SHA before running.
fn main() {
    let src = std::fs::read(".cache/wsa_enlil.mrid00000000.suball.nc").unwrap();
    assert_eq!(src.len(), 137338456);
    assert!(src.windows(5).take(1200).any(|x| x == b"58674"));
    let mut out = Vec::new();
    let mut push = |x: f32| out.extend(x.to_le_bytes());
    let read = |i: usize| f32::from_be_bytes(src[i..i + 4].try_into().unwrap());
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
                push(cal(62312280, 246254.90625, 693843.625) / 1000.);
                push(cal(31162200, 8.582662255704517e-22, 1.860325888909309e-18));
            }
        }
    }
    std::fs::write("web/resources/58674.enlil", out).unwrap();
}
