// Streamlined desktop shell.
//
// Goal: when the window is closed to the tray, the webview is destroyed (its
// memory is freed) and only a tiny background task remains — one WebSocket to
// the signaling server, waiting for an "incoming file" notice so it can raise a
// native notification. This is the lowest-footprint design that can still
// notify. The app stays alive with no window via prevent_exit + a tray icon.

use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Mutex;
use std::time::Duration;

use futures_util::{SinkExt, StreamExt};
use serde::{Deserialize, Serialize};
use tauri::menu::{Menu, MenuItem};
use tauri::tray::{MouseButton, TrayIconBuilder, TrayIconEvent};
use tauri::{AppHandle, Manager, State, WebviewUrl, WebviewWindowBuilder, WindowEvent};
use tauri_plugin_notification::NotificationExt;
use tokio::time::timeout;

// true while the main webview window exists/visible; gates whether the
// background helper raises a native notification (the webview handles its own).
static WINDOW_VISIBLE: AtomicBool = AtomicBool::new(true);
// set only by the tray "Quit" item, so window-close keeps the app running.
static QUITTING: AtomicBool = AtomicBool::new(false);
// true when launched by the OS at sign-in (--hidden): the webview boots just
// long enough to hand the room to the helper, then retires to the tray.
static LAUNCHED_HIDDEN: AtomicBool = AtomicBool::new(false);
static QUICK_MODE: AtomicBool = AtomicBool::new(false);

const FULL_W: f64 = 1200.0;
const FULL_H: f64 = 760.0;
const QUICK_W: f64 = 420.0;
const QUICK_H: f64 = 640.0;

#[derive(Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct RoomInfo {
    signaling_url: String,
    room: String,
    code: String,
    self_id: String,
}

#[derive(Default)]
struct Helper {
    handle: Mutex<Option<tauri::async_runtime::JoinHandle<()>>>,
    room: Mutex<Option<RoomInfo>>,
}

// ---- background WebSocket helper -------------------------------------------

const HELPER_IDLE: Duration = Duration::from_secs(30);
const HELPER_CONNECT: Duration = Duration::from_secs(15);

fn helper_backoff(failures: u32) -> Duration {
    Duration::from_secs((3u64 << failures.min(5)).min(60))
}

async fn run_helper(app: AppHandle, info: RoomInfo) {
    let url = format!("{}?room={}", info.signaling_url, info.room);
    let mut failures = 0;
    loop {
        match timeout(HELPER_CONNECT, tokio_tungstenite::connect_async(&url)).await {
            Ok(Ok((ws, _))) => {
                failures = 0;
                let (mut write, mut read) = ws.split();
                // Join as a LISTENER under a distinct id. Using the webview's own
                // device id here made the server route WebRTC signalling to
                // whichever socket it found first — often this one, which drops
                // it — so peers could never finish connecting. Listeners are
                // excluded from the peer mesh and only receive "notify".
                let join = serde_json::json!({
                    "type": "join",
                    "room": info.room,
                    "id": format!("{}#helper", info.self_id),
                    "role": "listener"
                })
                .to_string();
                if write
                    .send(tokio_tungstenite::tungstenite::Message::Text(join))
                    .await
                    .is_err()
                {
                    // fall through to reconnect
                } else {
                    let mut waiting_for_pong = false;
                    loop {
                        let msg = match timeout(HELPER_IDLE, read.next()).await {
                            Ok(Some(Ok(msg))) => msg,
                            Ok(_) => break,
                            Err(_) if waiting_for_pong => break,
                            Err(_) => {
                                waiting_for_pong = true;
                                let ping = tokio_tungstenite::tungstenite::Message::Ping(Vec::new());
                                if write.send(ping).await.is_err() {
                                    break;
                                }
                                continue;
                            }
                        };
                        waiting_for_pong = false;
                        if let tokio_tungstenite::tungstenite::Message::Text(txt) = msg {
                            if let Ok(v) = serde_json::from_str::<serde_json::Value>(&txt) {
                                if v.get("type").and_then(|t| t.as_str()) == Some("notify") {
                                    // The webview, when present, shows its own
                                    // in-app + OS notification; only notify from
                                    // here when there's no window to do so.
                                    if !WINDOW_VISIBLE.load(Ordering::Relaxed) {
                                        let name =
                                            v.get("name").and_then(|n| n.as_str()).unwrap_or("a file");
                                        let from = v
                                            .get("fromName")
                                            .and_then(|n| n.as_str())
                                            .unwrap_or("a linked device");
                                        let _ = app
                                            .notification()
                                            .builder()
                                            .title("Streamlined — incoming file")
                                            .body(format!("\"{}\" from {}", name, from))
                                            .show();
                                    }
                                }
                            }
                        }
                    }
                }
            }
            Ok(Err(e)) => log::warn!("helper ws connect failed: {e}"),
            Err(_) => log::warn!("helper ws connect timed out"),
        }
        // reconnect after a short backoff (task is aborted on leave/replace)
        tokio::time::sleep(helper_backoff(failures)).await;
        failures += 1;
    }
}

// ---- commands invoked from the webview -------------------------------------

#[tauri::command]
fn set_active_room(app: AppHandle, helper: State<'_, Helper>, info: RoomInfo) {
    *helper.room.lock().unwrap() = Some(info.clone());
    let mut h = helper.handle.lock().unwrap();
    if let Some(old) = h.take() {
        old.abort();
    }
    let app2 = app.clone();
    *h = Some(tauri::async_runtime::spawn(
        async move { run_helper(app2, info).await },
    ));
}

#[tauri::command]
fn get_active_room(helper: State<'_, Helper>) -> Option<RoomInfo> {
    helper.room.lock().unwrap().clone()
}

#[tauri::command]
fn clear_active_room(helper: State<'_, Helper>) {
    *helper.room.lock().unwrap() = None;
    if let Some(old) = helper.handle.lock().unwrap().take() {
        old.abort();
    }
}

// ---- distribution channel ----------------------------------------------------

/// True when this process runs from an MSIX package — i.e. the copy installed
/// from the Microsoft Store. That copy is updated by the Store and must not
/// replace itself, and its registry writes are virtualised, so the Run-key
/// autostart the direct-download build uses would silently do nothing.
#[cfg(target_os = "windows")]
fn is_packaged() -> bool {
    #[link(name = "kernel32")]
    extern "system" {
        fn GetCurrentPackageFullName(
            package_full_name_length: *mut u32,
            package_full_name: *mut u16,
        ) -> i32;
    }
    // Asked with an empty buffer, a packaged process answers "buffer too
    // small" (it has a name to return); an unpackaged one answers
    // APPMODEL_ERROR_NO_PACKAGE (15700).
    const ERROR_INSUFFICIENT_BUFFER: i32 = 122;
    let mut len: u32 = 0;
    let rc = unsafe { GetCurrentPackageFullName(&mut len, std::ptr::null_mut()) };
    rc == ERROR_INSUFFICIENT_BUFFER
}

#[cfg(not(target_os = "windows"))]
fn is_packaged() -> bool {
    false
}

/// "store" for the Microsoft Store copy, "direct" for the GitHub installer.
#[tauri::command]
fn distribution() -> String {
    let channel = if is_packaged() { "store" } else { "direct" };
    channel.to_string()
}

const STORE_MANAGES_UPDATES: &str =
    "This copy of Streamlined came from the Microsoft Store, which keeps it up to date.";

// Download + install the latest signed update, then relaunch.
#[tauri::command]
async fn run_update(app: AppHandle) -> Result<bool, String> {
    if is_packaged() {
        return Err(STORE_MANAGES_UPDATES.into());
    }
    use tauri_plugin_updater::UpdaterExt;
    let updater = app.updater().map_err(|e| e.to_string())?;
    match updater.check().await.map_err(|e| e.to_string())? {
        Some(update) => {
            update
                .download_and_install(|_, _| {}, || {})
                .await
                .map_err(|e| e.to_string())?;
            app.restart();
            #[allow(unreachable_code)]
            Ok(true)
        }
        None => Ok(false),
    }
}

// Rollback: open the prior release's signed installer so the user can reinstall
// it. (Silent in-place rollback is a later refinement.)
#[tauri::command]
fn open_external(url: String) -> Result<(), String> {
    // This can be reached with a link pasted on ANOTHER device via the synced
    // clipboard, so only ever hand plain http(s) URLs to Windows.
    if !(url.starts_with("https://") || url.starts_with("http://")) {
        return Err("only http(s) links can be opened".into());
    }
    // Without a shell only quoting can break the argument; `&` must pass for query strings.
    if url.chars().any(|c| c.is_whitespace() || c == '"') {
        return Err("link contains unsupported characters".into());
    }
    #[cfg(target_os = "windows")]
    {
        // No shell in between: `cmd /C start` expanded %VARS% inside the link.
        std::process::Command::new("rundll32")
            .args(["url.dll,FileProtocolHandler", &url])
            .spawn()
            .map_err(|e| e.to_string())?;
        return Ok(());
    }
    #[cfg(not(target_os = "windows"))]
    {
        let _ = url;
        Err("unsupported".into())
    }
}

// ---- save-to-folder ----------------------------------------------------------

// The save folder is kept here, not in the webview: only the native folder
// picker can set it, so script running in the page can never aim a file write
// (or an "open") at some other folder, such as the Windows Startup folder.
fn save_folder_record(app: &AppHandle) -> Option<std::path::PathBuf> {
    app.path().app_config_dir().ok().map(|d| d.join("save_folder.txt"))
}

fn stored_save_folder(app: &AppHandle) -> Option<std::path::PathBuf> {
    let text = std::fs::read_to_string(save_folder_record(app)?).ok()?;
    let dir = std::path::PathBuf::from(text.trim());
    if dir.is_dir() {
        Some(dir)
    } else {
        None
    }
}

/// True when `path` resolves to somewhere inside `root`.
fn is_inside(root: &std::path::Path, path: &std::path::Path) -> bool {
    match (root.canonicalize(), path.canonicalize()) {
        (Ok(r), Ok(p)) => p.starts_with(r),
        _ => false,
    }
}

fn require_inside_save_folder(app: &AppHandle, path: &std::path::Path) -> Result<(), String> {
    let root = stored_save_folder(app).ok_or("no save folder is chosen")?;
    if is_inside(&root, path) {
        Ok(())
    } else {
        Err("only files saved into your save folder can be opened here".into())
    }
}

/// Ask the user for a destination folder and remember it. None if they cancel.
#[tauri::command]
async fn pick_folder(app: AppHandle) -> Result<Option<String>, String> {
    use tauri_plugin_dialog::DialogExt;
    let (tx, rx) = tokio::sync::oneshot::channel();
    app.dialog().file().pick_folder(move |p| {
        let _ = tx.send(p);
    });
    let Some(picked) = rx.await.map_err(|e| e.to_string())? else {
        return Ok(None);
    };
    let dir = picked.to_string();
    let record = save_folder_record(&app).ok_or("no app config folder")?;
    if let Some(parent) = record.parent() {
        std::fs::create_dir_all(parent).map_err(|e| e.to_string())?;
    }
    std::fs::write(&record, &dir).map_err(|e| e.to_string())?;
    Ok(Some(dir))
}

/// The folder chosen with pick_folder, if it still exists.
#[tauri::command]
fn get_save_folder(app: AppHandle) -> Option<String> {
    stored_save_folder(&app).map(|d| d.to_string_lossy().to_string())
}

#[tauri::command]
fn clear_save_folder(app: AppHandle) {
    if let Some(record) = save_folder_record(&app) {
        let _ = std::fs::remove_file(record);
    }
}

/// Write a received file into the chosen save folder. `b64` is the file's
/// bytes, base64-encoded.
#[tauri::command]
fn save_into_folder(app: AppHandle, name: String, b64: String) -> Result<String, String> {
    use base64::{engine::general_purpose::STANDARD, Engine};
    use std::path::Path;

    let dir_path = stored_save_folder(&app).ok_or("save folder is not available")?;

    let rel = safe_relative_path(&name)?;
    let mut target = dir_path.join(&rel);

    // Belt and braces: whatever the segments were, the result must still sit
    // inside the chosen folder once the OS has normalised it.
    let canon_dir = dir_path.canonicalize().map_err(|e| e.to_string())?;
    if let Some(parent) = target.parent() {
        std::fs::create_dir_all(parent).map_err(|e| e.to_string())?;
        let canon_parent = parent.canonicalize().map_err(|e| e.to_string())?;
        if !canon_parent.starts_with(&canon_dir) {
            return Err("unsafe file path".into());
        }
    }

    // Never overwrite: fall back to "name (2).ext", "name (3).ext", ...
    if target.exists() {
        let file_name = target
            .file_name()
            .map(|s| s.to_owned())
            .ok_or_else(|| "invalid file name".to_string())?;
        let parent = target.parent().map(|p| p.to_path_buf()).unwrap_or(dir_path.clone());
        let stem = Path::new(&file_name)
            .file_stem()
            .map(|s| s.to_string_lossy().to_string())
            .unwrap_or_else(|| "file".into());
        let ext = Path::new(&file_name)
            .extension()
            .map(|s| format!(".{}", s.to_string_lossy()))
            .unwrap_or_default();
        for n in 2..10_000 {
            let cand = parent.join(format!("{} ({}){}", stem, n, ext));
            if !cand.exists() {
                target = cand;
                break;
            }
        }
    }

    let bytes = STANDARD.decode(b64.as_bytes()).map_err(|e| e.to_string())?;
    std::fs::write(&target, &bytes).map_err(|e| e.to_string())?;
    Ok(target.to_string_lossy().to_string())
}

/// Turn a peer-supplied file name into a relative path that cannot escape the
/// destination folder. A sent folder keeps its structure in the name
/// ("trip/day1/a.jpg") and we want that recreated — but the name arrives from
/// another device, so every segment is checked.
fn safe_relative_path(name: &str) -> Result<std::path::PathBuf, String> {
    use std::path::PathBuf;
    let mut rel = PathBuf::new();
    let segments: Vec<&str> = name.split(['/', '\\']).filter(|p| !p.is_empty()).collect();
    if segments.is_empty() {
        return Err("invalid file name".into());
    }
    for seg in &segments {
        let t = seg.trim();
        // "." and ".." climb or stall; a colon smuggles in a drive letter or an
        // NTFS alternate data stream; control characters have no business here.
        if t.is_empty()
            || t == "."
            || t == ".."
            || t.contains(':')
            || t.chars().any(|c| c.is_control())
        {
            return Err("unsafe file name".into());
        }
        rel.push(t);
    }
    Ok(rel)
}

#[cfg(test)]
mod tests {
    use super::safe_relative_path;
    use std::path::Path;

    #[test]
    fn an_unpackaged_process_is_the_direct_download_build() {
        // `cargo test` never runs inside an MSIX package, so on Windows this
        // exercises the real GetCurrentPackageFullName call and its
        // "no package" answer; elsewhere it checks the non-Windows stub.
        assert!(!super::is_packaged());
        assert_eq!(super::distribution(), "direct");
    }

    #[test]
    fn hidden_boot_flag_is_one_shot() {
        use std::sync::atomic::Ordering;
        super::LAUNCHED_HIDDEN.store(true, Ordering::Relaxed);
        assert!(super::launch_hidden(), "the sign-in boot should see the flag");
        assert!(
            !super::launch_hidden(),
            "a window reopened from the tray must NOT be told to hide again"
        );
    }

    #[test]
    fn helper_backs_off_to_a_minute_at_most() {
        let waits: Vec<u64> = [0, 1, 2, 5, 40].iter().map(|n| super::helper_backoff(*n).as_secs()).collect();
        assert_eq!(waits, [3, 6, 12, 60, 60]);
    }

    #[test]
    fn keeps_a_sent_folders_structure() {
        let p = safe_relative_path("trip/day1/a.jpg").unwrap();
        assert_eq!(p, Path::new("trip").join("day1").join("a.jpg"));
    }

    #[test]
    fn plain_names_pass_through() {
        assert_eq!(safe_relative_path("photo.png").unwrap(), Path::new("photo.png"));
    }

    #[test]
    fn rejects_traversal() {
        for bad in ["../evil.exe", "a/../../evil", "..", "./../x", "a/./../../b"] {
            assert!(safe_relative_path(bad).is_err(), "should reject {bad}");
        }
    }

    #[test]
    fn rejects_drive_qualified_paths() {
        for bad in ["C:/Windows/System32/x.dll", "C:evil", "a/b:stream"] {
            assert!(safe_relative_path(bad).is_err(), "should reject {bad}");
        }
    }

    #[test]
    fn rejects_backslash_traversal() {
        assert!(safe_relative_path("..\\..\\evil").is_err());
        assert!(safe_relative_path("a\\..\\..\\b").is_err());
    }

    #[test]
    fn rejects_empty_and_control_characters() {
        assert!(safe_relative_path("").is_err());
        assert!(safe_relative_path("///").is_err());
        assert!(safe_relative_path("bad\u{0}name").is_err());
    }

    #[test]
    fn only_paths_inside_the_save_folder_count() {
        let root = std::env::temp_dir().join(format!("sl-inside-{}", std::process::id()));
        let inner = root.join("sub");
        std::fs::create_dir_all(&inner).unwrap();
        let file = inner.join("a.txt");
        std::fs::write(&file, b"x").unwrap();
        assert!(super::is_inside(&root, &file));
        assert!(!super::is_inside(&root, &std::env::temp_dir()), "the parent is outside");
        assert!(!super::is_inside(&root, &root.join("..").join("elsewhere.txt")), "missing or escaping paths fail");
        let _ = std::fs::remove_dir_all(&root);
    }

    #[test]
    fn a_leading_slash_stays_relative() {
        // "/a/b.txt" must land at a/b.txt INSIDE the chosen folder, not at the
        // filesystem root.
        assert_eq!(safe_relative_path("/a/b.txt").unwrap(), Path::new("a").join("b.txt"));
    }
}

/// Open a saved file with whatever application handles it.
#[tauri::command]
fn open_saved_file(app: AppHandle, path: String) -> Result<(), String> {
    use std::path::Path;
    let p = Path::new(&path);
    if !p.is_file() {
        return Err("that file is no longer there".into());
    }
    require_inside_save_folder(&app, p)?;
    // explorer.exe receives the path as a single argument, so there is no shell
    // to reinterpret anything inside it.
    #[cfg(target_os = "windows")]
    {
        std::process::Command::new("explorer")
            .arg(p)
            .spawn()
            .map_err(|e| e.to_string())?;
        return Ok(());
    }
    // Attributes can't sit on a bare expression, so the fallback needs a block
    // (same shape as open_external above).
    #[cfg(not(target_os = "windows"))]
    {
        let _ = p;
        Err("unsupported".into())
    }
}

/// Reveal a saved file in the file manager, selected.
#[tauri::command]
fn reveal_saved_file(app: AppHandle, path: String) -> Result<(), String> {
    use std::path::Path;
    let p = Path::new(&path);
    if !p.exists() {
        return Err("that file is no longer there".into());
    }
    require_inside_save_folder(&app, p)?;
    #[cfg(target_os = "windows")]
    {
        std::process::Command::new("explorer")
            .arg(format!("/select,{}", p.display()))
            .spawn()
            .map_err(|e| e.to_string())?;
        return Ok(());
    }
    // Attributes can't sit on a bare expression, so the fallback needs a block
    // (same shape as open_external above).
    #[cfg(not(target_os = "windows"))]
    {
        let _ = p;
        Err("unsupported".into())
    }
}

// ---- startup launch (autostart) ----------------------------------------------

#[tauri::command]
fn get_autostart(app: AppHandle) -> Result<bool, String> {
    if is_packaged() {
        return Ok(false); // the Run-key mechanism can't work from a package
    }
    use tauri_plugin_autostart::ManagerExt;
    app.autolaunch().is_enabled().map_err(|e| e.to_string())
}

#[tauri::command]
fn set_autostart(app: AppHandle, enable: bool) -> Result<(), String> {
    if is_packaged() {
        // Writing the Run key from inside a package "succeeds" into a private
        // virtual registry and never takes effect — refuse instead of lying.
        return Err("Launch at startup isn't available in the Microsoft Store version yet.".into());
    }
    use tauri_plugin_autostart::ManagerExt;
    let al = app.autolaunch();
    if enable {
        al.enable().map_err(|e| e.to_string())
    } else {
        al.disable().map_err(|e| e.to_string())
    }
}

// Did the OS launch us at sign-in? (--hidden is passed by the autostart entry.)
#[tauri::command]
fn launch_hidden() -> bool {
    // ONE-SHOT. Only the very first webview of a sign-in boot should retire
    // itself. This used to be a plain load, and the flag was never cleared — so
    // every window rebuilt from the tray asked "was I launched hidden?", heard
    // yes, and closed itself again a moment after appearing.
    LAUNCHED_HIDDEN.swap(false, Ordering::Relaxed)
}

// Close the main window (webview destroyed, memory freed); tray + helper live on.
#[tauri::command]
fn retire_to_tray(app: AppHandle) {
    if let Some(w) = app.get_webview_window("main") {
        WINDOW_VISIBLE.store(false, Ordering::Relaxed);
        let _ = w.close();
    }
}

// ---- window/tray helpers ----------------------------------------------------

fn show_main(app: &AppHandle) {
    // Someone explicitly asked for the window (tray click, second launch,
    // notification). That always ends "hidden boot" mode, whatever state the
    // first webview got to.
    LAUNCHED_HIDDEN.store(false, Ordering::Relaxed);
    if let Some(w) = app.get_webview_window("main") {
        // restore rather than spawn: unminimize first, or a minimized window
        // "shows" without ever appearing.
        let _ = w.unminimize();
        if QUICK_MODE.swap(false, Ordering::Relaxed) {
            let _ = w.set_size(tauri::LogicalSize::new(FULL_W, FULL_H));
            let _ = w.center();
        }
        let _ = w.show();
        let _ = w.set_focus();
    } else if WebviewWindowBuilder::new(app, "main", WebviewUrl::default())
        .title("Streamlined")
        .inner_size(FULL_W, FULL_H)
        .min_inner_size(380.0, 560.0)
        .build()
        .is_ok()
    {
        // A rebuilt window is a NEW window object — re-arm the close-to-tray
        // handler, otherwise closing it a second time bypasses the tray logic.
        attach_close_to_tray(app);
    }
    WINDOW_VISIBLE.store(true, Ordering::Relaxed);
}

fn show_quick(app: &AppHandle) {
    LAUNCHED_HIDDEN.store(false, Ordering::Relaxed);
    let w = match app.get_webview_window("main") {
        Some(w) => w,
        None => match WebviewWindowBuilder::new(app, "main", WebviewUrl::default())
            .title("Streamlined")
            .inner_size(QUICK_W, QUICK_H)
            .min_inner_size(380.0, 560.0)
            .visible(false)
            .build()
        {
            Ok(w) => {
                attach_close_to_tray(app);
                w
            }
            Err(_) => return,
        },
    };
    QUICK_MODE.store(true, Ordering::Relaxed);
    let _ = w.unminimize();
    let _ = w.unmaximize();
    let _ = w.set_size(tauri::LogicalSize::new(QUICK_W, QUICK_H));
    if let (Ok(Some(m)), Ok(outer)) = (w.current_monitor(), w.outer_size()) {
        let area = m.work_area();
        let margin = (12.0 * m.scale_factor()) as i32;
        let x = area.position.x + area.size.width as i32 - outer.width as i32 - margin;
        let y = area.position.y + area.size.height as i32 - outer.height as i32 - margin;
        let _ = w.set_position(tauri::PhysicalPosition::new(x, y));
    }
    let _ = w.eval("window.__slQuick && window.__slQuick()");
    let _ = w.show();
    let _ = w.set_focus();
    WINDOW_VISIBLE.store(true, Ordering::Relaxed);
}

fn attach_close_to_tray(app: &AppHandle) {
    if let Some(window) = app.get_webview_window("main") {
        window.on_window_event(move |event| {
            if let WindowEvent::CloseRequested { .. } = event {
                // Let the webview be destroyed (frees its memory). prevent_exit
                // in the run loop keeps the process + tray + helper alive.
                WINDOW_VISIBLE.store(false, Ordering::Relaxed);
            }
        });
    }
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        // Must be registered FIRST. The app deliberately outlives its window
        // (tray + background helper), so launching it again — Start menu,
        // desktop shortcut, autostart — used to spawn a whole second process,
        // each adding its own tray icon. Now the second launch just restores
        // the running one and exits.
        .plugin(tauri_plugin_single_instance::init(|app, _argv, _cwd| {
            show_main(app);
        }))
        .plugin(tauri_plugin_notification::init())
        .plugin(tauri_plugin_updater::Builder::new().build())
        .plugin(tauri_plugin_process::init())
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_autostart::init(
            tauri_plugin_autostart::MacosLauncher::LaunchAgent,
            Some(vec!["--hidden"]),
        ))
        .manage(Helper::default())
        .invoke_handler(tauri::generate_handler![
            set_active_room,
            get_active_room,
            clear_active_room,
            run_update,
            open_external,
            get_autostart,
            set_autostart,
            pick_folder,
            get_save_folder,
            clear_save_folder,
            save_into_folder,
            open_saved_file,
            reveal_saved_file,
            launch_hidden,
            retire_to_tray,
            distribution
        ])
        .setup(|app| {
            if cfg!(debug_assertions) {
                app.handle().plugin(
                    tauri_plugin_log::Builder::default()
                        .level(log::LevelFilter::Info)
                        .build(),
                )?;
            }

            let handle = app.handle();

            // tray with Quick send / Show / Quit
            let quick_item = MenuItem::with_id(app, "quick", "Quick send", true, None::<&str>)?;
            let show_item = MenuItem::with_id(app, "show", "Show Streamlined", true, None::<&str>)?;
            let quit_item = MenuItem::with_id(app, "quit", "Quit", true, None::<&str>)?;
            let menu = Menu::with_items(app, &[&quick_item, &show_item, &quit_item])?;
            TrayIconBuilder::new()
                .icon(app.default_window_icon().unwrap().clone())
                .tooltip("Streamlined")
                .menu(&menu)
                .show_menu_on_left_click(false)
                .on_menu_event(|app, event| match event.id.as_ref() {
                    "quick" => show_quick(app),
                    "show" => show_main(app),
                    "quit" => {
                        QUITTING.store(true, Ordering::Relaxed);
                        app.exit(0);
                    }
                    _ => {}
                })
                .on_tray_icon_event(|tray, event| {
                    if let TrayIconEvent::Click { button: MouseButton::Left, .. } = event {
                        show_main(tray.app_handle());
                    }
                })
                .build(app)?;

            // Autostart boot: keep the window hidden. The webview loads, rejoins
            // the network, hands it to the helper, then calls retire_to_tray.
            if std::env::args().any(|a| a == "--hidden") {
                LAUNCHED_HIDDEN.store(true, Ordering::Relaxed);
                WINDOW_VISIBLE.store(false, Ordering::Relaxed);
                if let Some(w) = app.get_webview_window("main") {
                    let _ = w.hide();
                }
            }

            attach_close_to_tray(handle);
            Ok(())
        })
        .build(tauri::generate_context!())
        .expect("error while building tauri application")
        .run(|_app, event| {
            if let tauri::RunEvent::ExitRequested { api, code, .. } = event {
                // code == None  -> the last window closed: stay alive in the tray.
                // code == Some  -> an explicit exit (tray Quit, or the updater
                // restarting into the new version): MUST be allowed through,
                // otherwise in-place updates deadlock against the installer.
                if code.is_none() && !QUITTING.load(Ordering::Relaxed) {
                    api.prevent_exit();
                }
            }
        });
}
