//! The desktop shell around the web bundle.
//!
//! The app is a local-first static site: every calculation is local, audit
//! records live in IndexedDB on-device, and nothing talks to a network except
//! the signed updater channel. This file keeps the native IPC surface minimal.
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
#[cfg(desktop)]
use tauri_plugin_global_shortcut::{GlobalShortcutExt, ShortcutState};

#[cfg(desktop)]
#[tauri::command]
fn set_bench_shortcut(app: tauri::AppHandle, enabled: bool) -> Result<(), String> {
  let manager = app.global_shortcut();
  let chord = "Alt+Shift+L";
  if enabled == manager.is_registered(chord) {
    return Ok(());
  }
  if !enabled {
    return manager.unregister(chord).map_err(|err| err.to_string());
  }
  manager.on_shortcut(chord, |app, _, event| {
    if event.state() != ShortcutState::Pressed {
      return;
    }
    if let Some(window) = app.get_webview_window("main") {
      if window.is_visible().unwrap_or(false) && window.is_focused().unwrap_or(false) {
        let _ = window.hide();
      } else {
        let _ = window.unminimize();
        let _ = window.show();
        let _ = window.set_focus();
      }
    }
  }).map_err(|err| err.to_string())
}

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
  }))
    .plugin(tauri_plugin_window_state::Builder::default().build())
    .plugin(tauri_plugin_fs::init())
    .plugin(tauri_plugin_dialog::init())
    .plugin(tauri_plugin_global_shortcut::Builder::new().build())
    .invoke_handler(tauri::generate_handler![set_bench_shortcut]);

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
