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
fn recover_offscreen(window: &tauri::WebviewWindow) -> tauri::Result<()> {
  let origin = window.outer_position()?;
  let size = window.outer_size()?;
  let (x, y) = (i64::from(origin.x), i64::from(origin.y));
  let (width, height) = (i64::from(size.width), i64::from(size.height));
  let monitors = window.available_monitors()?;
  let visible = monitors.iter().any(|monitor| {
    let area = monitor.work_area();
    let (left, top) = (i64::from(area.position.x), i64::from(area.position.y));
    let right = left + i64::from(area.size.width);
    let bottom = top + i64::from(area.size.height);
    (x + width).min(right) - x.max(left) >= width.min(48)
      && (y + height.min(32)).min(bottom) - y.max(top) >= height.min(16)
  });
  if !visible {
    if let Some(primary) = window.primary_monitor()?.or_else(|| monitors.into_iter().next()) {
      let area = primary.work_area();
      let x = area.position.x.saturating_add((area.size.width.saturating_sub(size.width) / 2) as i32);
      let y = area.position.y.saturating_add((area.size.height.saturating_sub(size.height) / 2) as i32);
      let maximized = window.is_maximized()?;
      let fullscreen = window.is_fullscreen()?;
      if fullscreen { window.set_fullscreen(false)?; }
      if maximized { window.unmaximize()?; }
      let moved = window.set_position(tauri::PhysicalPosition::new(x, y));
      if maximized { window.maximize()?; }
      if fullscreen { window.set_fullscreen(true)?; }
      moved?;
    }
  }
  Ok(())
}

#[cfg(desktop)]
fn show_main(window: &tauri::WebviewWindow) {
  let _ = window.unminimize();
  if let Err(error) = recover_offscreen(window) {
    log::warn!("Could not recover desktop window position: {error}");
  }
  let _ = window.show();
  let _ = window.set_focus();
}

#[cfg(desktop)]
#[derive(serde::Serialize)]
struct ShortcutError {
  code: &'static str,
  shortcut: &'static str,
  detail: String,
}

#[cfg(desktop)]
#[tauri::command]
fn set_bench_shortcut(app: tauri::AppHandle, enabled: bool) -> Result<(), ShortcutError> {
  let manager = app.global_shortcut();
  let chord = "Alt+Shift+L";
  if enabled == manager.is_registered(chord) {
    return Ok(());
  }
  if !enabled {
    return manager.unregister(chord).map_err(|err| ShortcutError {
      code: "unregister_failed", shortcut: chord, detail: err.to_string(),
    });
  }
  manager.on_shortcut(chord, |app, _, event| {
    if event.state() != ShortcutState::Pressed {
      return;
    }
    if let Some(window) = app.get_webview_window("main") {
      if window.is_visible().unwrap_or(false) && window.is_focused().unwrap_or(false) {
        let _ = window.hide();
      } else {
        show_main(&window);
      }
    }
  }).map_err(|err| ShortcutError {
    code: "registration_failed", shortcut: chord, detail: err.to_string(),
  })
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
  let builder = tauri::Builder::default();

  #[cfg(desktop)]
  let builder = builder.plugin(tauri_plugin_single_instance::init(|app, _args, _cwd| {
    if let Some(window) = app.get_webview_window("main") {
      show_main(&window);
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
      #[cfg(desktop)]
      if let Some(window) = app.get_webview_window("main") {
        show_main(&window);
      }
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
