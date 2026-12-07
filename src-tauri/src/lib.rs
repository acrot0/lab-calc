//! The desktop shell around the web bundle.
//!
//! The app is a local-first static site: every calculation is local, audit
//! records live in IndexedDB on-device, and nothing talks to a network except
//! the signed updater channel. This file keeps the native IPC surface minimal.
//!
//! ## What is not here
//!
//! No custom Tauri commands, and least-privilege permissions only in
//! `capabilities/default.json` (`core:default`, `updater:default`,
//! `process:allow-restart`).
//!
//! ## Plugins
//!
//! - `tauri-plugin-single-instance` (desktop): focuses the existing window if
//!   the user launches a second instance instead of opening a duplicate window
//!   that could contend for IndexedDB locks.
//! - `tauri-plugin-updater` + `tauri-plugin-process`: signed self-updates
//!   verified against `plugins.updater.pubkey` in `tauri.conf.json`, with
//!   `process` scoped strictly to `process:allow-restart` for post-install
//!   relaunch.

#[cfg(desktop)]
use tauri::Manager;

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
  let builder = tauri::Builder::default();

  #[cfg(desktop)]
  let builder = builder.plugin(tauri_plugin_single_instance::init(|app, _args, _cwd| {
    if let Some(window) = app.get_webview_window("main") {
      let _ = window.unminimize();
      let _ = window.show();
      let _ = window.set_focus();
    }
  }));

  builder
    .plugin(tauri_plugin_updater::Builder::new().build())
    .plugin(tauri_plugin_process::init())
    .setup(|app| {
      // Logging is compiled in for debug builds only so release builds never
      // write unrequested files to disk.
      if cfg!(debug_assertions) {
        app.handle().plugin(
          tauri_plugin_log::Builder::default()
            .level(log::LevelFilter::Info)
            .build(),
        )?;
      }
      Ok(())
    })
    .run(tauri::generate_context!())
    .expect("error while running tauri application");
}
