fn main() {
    println!("cargo:rustc-check-cfg=cfg(veloq_unseal)");
    println!("cargo:rustc-cfg=veloq_unseal");
}
