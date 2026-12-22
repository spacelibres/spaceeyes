// rustc --edition 2024 -O tools/gaia.rs -o .cache/pack; run from repository root.
// ESA Gaia Archive TAP CSV queries in prepare-sky-guide.py and same columns for
// gaia174.csv: 9.5 <= phot_g_mean_mag < 10.5. band176-{i}.csv:
// 10.5 <= phot_g_mean_mag < 11.1 AND 5*i <= ra < 5*(i+1), i=0..71.
// NASA bin identities: validation/eyes-stars.json.
use std::{
    collections::{HashMap, HashSet},
    fs,
};
fn main() {
    let mut bins = HashMap::<i32, Vec<[f64; 3]>>::new();
    let (w, q) = (0.9791532214288992, 0.2031230389823101);
    let (cos, sin) = (1. - 2. * q * q, 2. * w * q);
    for i in 0..6 {
        let bytes = fs::read(format!(".cache/eyes-stars-analysis/stars.{i}.bin")).unwrap();
        for r in bytes[4..].chunks_exact(23) {
            let read = |i: usize| f32::from_le_bytes(r[i..i + 4].try_into().unwrap()) as f64;
            let (a, b, c) = (read(11), read(15), read(19));
            let len = a.hypot(b).hypot(c);
            let p = [
                c / len,
                (-a * cos - b * sin) / len,
                (-a * sin + b * cos) / len,
            ];
            bins.entry((p[2] * 10000.) as i32).or_default().push(p);
        }
    }
    let mut tiles = vec![Vec::new(); 288];
    let mut ids = HashSet::new();
    for file in ["gaia0".to_owned(), "gaia174".to_owned()]
        .into_iter()
        .chain((0..72).map(|i| format!("band176-{i}")))
    {
        let csv = fs::read_to_string(format!(".cache/{file}.csv")).unwrap();
        for row in csv.lines().skip(1) {
            let v: Vec<_> = row.split(',').collect();
            let id = v[0].parse::<u64>().unwrap();
            assert!(ids.insert(id));
            let dec = v[2].parse::<f64>().unwrap();
            let pm = |i: usize| v[i].parse::<f64>().unwrap_or(0.) * 16. / 3.6e6;
            let ra =
                (v[1].parse::<f64>().unwrap() - pm(3) / dec.to_radians().cos()).rem_euclid(360.);
            let dec = dec - pm(4);
            let g = v[5].parse::<f32>().unwrap();
            assert!(g.is_finite() && g <= 11.1 && ra.is_finite() && dec.abs() <= 90.);
            assert_eq!(g >= 10.5, file.starts_with("band176-"));
            let (s, c) = dec.to_radians().sin_cos();
            let (y, x) = ra.to_radians().sin_cos();
            let k = (s * 10000.) as i32;
            // Avoid double light from ambiguous NASA/Gaia associations within 6 arcsec.
            if (k - 1..=k + 1)
                .flat_map(|j| bins.get(&j).into_iter().flatten())
                .any(|p| p[0] * x * c + p[1] * y * c + p[2] * s > (6f64 / 3600.).to_radians().cos())
            {
                continue;
            }
            let tile = &mut tiles[(ra / 30.) as usize
                + 12 * (((dec + 90.) / 30.) as usize)
                + 72 * (usize::from(g >= 9.5) + usize::from(g >= 10.5) + usize::from(g >= 10.8))];
            tile.extend((ra as f32).to_le_bytes());
            tile.extend((dec as f32).to_le_bytes());
            tile.extend(g.to_le_bytes());
        }
    }
    assert_eq!(ids.len(), 663556 + 589338);
    assert!(tiles.iter().all(|t| !t.is_empty() && t.len() <= 300000));
    fs::create_dir_all("web/resources/gaia").unwrap();
    println!(
        "{} stars, largest tile {}",
        tiles.iter().map(Vec::len).sum::<usize>() / 12,
        tiles.iter().map(Vec::len).max().unwrap() / 12
    );
    for (i, tile) in tiles.iter().enumerate() {
        fs::write(format!("web/resources/gaia/{i}.gdr"), tile).unwrap();
    }
}
