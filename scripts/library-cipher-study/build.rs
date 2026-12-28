//! Compiles the C provider over aws-lc's libcrypto for the `awslc` build.

fn main() {
    println!("cargo:rerun-if-changed=src/provider_awslc.c");
    println!("cargo:rerun-if-env-changed=LIBSQLITE3_FLAGS");
    #[cfg(feature = "awslc")]
    {
        // aws-lc builds with every symbol prefixed so it can sit beside another
        // OpenSSL; the prefix header maps the plain names onto them.
        let include = std::env::var("DEP_AWS_LC_0_47_0_INCLUDE").expect("aws-lc-sys include dir");
        cc::Build::new()
            .file("src/provider_awslc.c")
            .include(include)
            .define("BORINGSSL_PREFIX", "aws_lc_0_47_0")
            .flag_if_supported("-Wno-unused-parameter")
            .cargo_metadata(false)
            .compile("study_provider_awslc");
        // Whole, because the cipher's archive that calls it is linked after it.
        let out = std::env::var("OUT_DIR").unwrap();
        println!("cargo:rustc-link-search=native={out}");
        println!("cargo:rustc-link-lib=static:+whole-archive=study_provider_awslc");
    }
}
