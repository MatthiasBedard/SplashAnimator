fn main() {
    // Tauri regenerates gen/android. Keep the plugin source in the repository.
    if let Some(project) = std::env::var_os("TAURI_ANDROID_PROJECT_PATH") {
        let src = std::path::PathBuf::from(project).join("app/src/main/java/studio/splash/animator");
        std::fs::create_dir_all(&src).unwrap();
        println!("cargo:rerun-if-changed=android/ProjectTreePlugin.kt");
        std::fs::copy("android/ProjectTreePlugin.kt", src.join("ProjectTreePlugin.kt")).unwrap();
    }
    println!("cargo:rerun-if-changed=icons");
    println!("cargo:rerun-if-env-changed=SPLASH_UPDATE_FEED");
    println!("cargo:rerun-if-env-changed=SPLASH_UPDATE_PUBLIC_KEY");
    tauri_build::build();
}
