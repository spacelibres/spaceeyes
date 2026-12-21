use std::{env, fs, path::PathBuf, process::Command};

fn main() {
    // Export the web host's public catalog at build time, without copying
    // discovery rules or requiring a Node runtime on the user's machine.
    println!("cargo:rerun-if-changed=../platform");
    println!("cargo:rerun-if-changed=export-catalog.mjs");
    let output = Command::new("node")
        .arg("export-catalog.mjs")
        .output()
        .expect("Node 24 required to export catalog");
    assert!(
        output.status.success(),
        "{}",
        String::from_utf8_lossy(&output.stderr)
    );
    fs::write(
        PathBuf::from(env::var_os("OUT_DIR").unwrap()).join("catalog.json"),
        output.stdout,
    )
    .unwrap();
}
