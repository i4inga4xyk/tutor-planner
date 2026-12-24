// The app is almost entirely TypeScript (src/). Rust hosts the window and the plugins
// (SQLite, dialogs, files, links, HTTP) plus a few small native helpers:
// - the one-shot localhost listener that receives Google's sign-in redirect,
// - the OS credential store (Windows Credential Manager / macOS Keychain) for the Google token,
// - swapping in a restored database file before the database is opened.
use std::fs;
use std::io::{ErrorKind, Read, Write};
use std::net::{TcpListener, TcpStream};
use std::path::Path;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};
use tauri::{AppHandle, Manager, State};

const SERVICE: &str = "com.tutorplanner.app";
const DB_FILE: &str = "tutor-planner.db";
const RESTORE_FILE: &str = "tutor-planner.restore.db";
const BEFORE_RESTORE_FILE: &str = "tutor-planner.before-restore.db";

// ---------- Google sign-in redirect (loopback) ----------

#[derive(Default)]
struct OAuth {
    listener: Mutex<Option<TcpListener>>,
    cancel: Arc<AtomicBool>,
}

/// Opens a listener on a free local port; the redirect URI is http://127.0.0.1:<port>.
#[tauri::command]
fn oauth_listen(state: State<OAuth>) -> Result<u16, String> {
    let listener = TcpListener::bind("127.0.0.1:0").map_err(|e| e.to_string())?;
    let port = listener.local_addr().map_err(|e| e.to_string())?.port();
    state.cancel.store(false, Ordering::SeqCst);
    *state.listener.lock().unwrap() = Some(listener);
    Ok(port)
}

/// Waits (up to 5 minutes) for the browser to come back; returns the redirect's query string.
#[tauri::command]
async fn oauth_wait(state: State<'_, OAuth>) -> Result<String, String> {
    let listener = state.listener.lock().unwrap().take().ok_or("Sign-in was not started")?;
    let cancel = state.cancel.clone();
    tauri::async_runtime::spawn_blocking(move || wait_for_redirect(listener, cancel))
        .await
        .map_err(|e| e.to_string())?
}

#[tauri::command]
fn oauth_cancel(state: State<OAuth>) {
    state.cancel.store(true, Ordering::SeqCst);
}

fn wait_for_redirect(listener: TcpListener, cancel: Arc<AtomicBool>) -> Result<String, String> {
    listener.set_nonblocking(true).map_err(|e| e.to_string())?;
    let deadline = Instant::now() + Duration::from_secs(300);
    loop {
        if cancel.load(Ordering::SeqCst) {
            return Err("cancelled".into());
        }
        if Instant::now() > deadline {
            return Err("Timed out waiting for Google sign-in".into());
        }
        match listener.accept() {
            Ok((mut stream, _)) => {
                let _ = stream.set_nonblocking(false);
                let _ = stream.set_read_timeout(Some(Duration::from_secs(5)));
                let mut buf = [0u8; 8192];
                let n = stream.read(&mut buf).unwrap_or(0);
                let request = String::from_utf8_lossy(&buf[..n]);
                let target = request.split_whitespace().nth(1).unwrap_or("/");
                let query = target.split_once('?').map(|(_, q)| q).unwrap_or("");
                if query.contains("code=") || query.contains("error=") {
                    respond(&mut stream, "200 OK", &result_page(query.contains("code=")));
                    return Ok(query.to_string());
                }
                respond(&mut stream, "404 Not Found", ""); // favicon and the like
            }
            Err(e) if e.kind() == ErrorKind::WouldBlock => std::thread::sleep(Duration::from_millis(100)),
            Err(e) => return Err(e.to_string()),
        }
    }
}

fn respond(stream: &mut TcpStream, status: &str, body: &str) {
    let _ = write!(
        stream,
        "HTTP/1.1 {status}\r\nContent-Type: text/html; charset=utf-8\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{body}",
        body.len()
    );
    let _ = stream.flush();
}

fn result_page(ok: bool) -> String {
    let (title, text) = if ok {
        ("Connected", "Tutor Planner is now connected to Google. You can close this tab and go back to the app.")
    } else {
        ("Not connected", "Google sign-in was cancelled. You can close this tab and try again from the app.")
    };
    format!(
        "<!doctype html><meta charset=utf-8><title>Tutor Planner</title>\
         <body style=\"font:16px system-ui,sans-serif;background:#f6f7fb;color:#1f2330;display:grid;place-items:center;height:90vh\">\
         <div style=\"text-align:center;max-width:420px\"><h1 style=\"color:#4f46e5\">{title}</h1><p>{text}</p></div>"
    )
}

// ---------- OS credential store ----------

fn entry(key: &str) -> Result<keyring::Entry, String> {
    keyring::Entry::new(SERVICE, key).map_err(|e| e.to_string())
}

#[tauri::command]
fn secret_get(key: String) -> Result<Option<String>, String> {
    match entry(&key)?.get_password() {
        Ok(v) => Ok(Some(v)),
        Err(keyring::Error::NoEntry) => Ok(None),
        Err(e) => Err(e.to_string()),
    }
}

#[tauri::command]
fn secret_set(key: String, value: String) -> Result<(), String> {
    entry(&key)?.set_password(&value).map_err(|e| e.to_string())
}

#[tauri::command]
fn secret_delete(key: String) -> Result<(), String> {
    match entry(&key)?.delete_credential() {
        Ok(()) | Err(keyring::Error::NoEntry) => Ok(()),
        Err(e) => Err(e.to_string()),
    }
}

// ---------- restore ----------

/// The frontend writes a validated backup to tutor-planner.restore.db and restarts the app;
/// here, before the database is opened, it replaces the live file (the old one is kept aside).
fn apply_pending_restore(dir: &Path) {
    let staged = dir.join(RESTORE_FILE);
    if !staged.exists() {
        return;
    }
    for suffix in ["", "-wal", "-shm"] {
        let live = dir.join(format!("{DB_FILE}{suffix}"));
        let aside = dir.join(format!("{BEFORE_RESTORE_FILE}{suffix}"));
        let _ = fs::remove_file(&aside);
        if live.exists() {
            let _ = fs::rename(&live, &aside);
        }
    }
    if let Err(e) = fs::rename(&staged, dir.join(DB_FILE)) {
        eprintln!("restore failed: {e}");
        let _ = fs::copy(dir.join(BEFORE_RESTORE_FILE), dir.join(DB_FILE));
    }
}

// ---------- error log ----------

/// Appends a frontend error to errors.log in the app's data folder (kept under ~256 KB).
#[tauri::command]
fn log_error(app: AppHandle, message: String) {
    let Ok(dir) = app.path().app_config_dir() else { return };
    let _ = fs::create_dir_all(&dir);
    let path = dir.join("errors.log");
    if fs::metadata(&path).map(|m| m.len() > 256 * 1024).unwrap_or(false) {
        let _ = fs::rename(&path, dir.join("errors.old.log"));
    }
    let secs = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_secs())
        .unwrap_or(0);
    eprintln!("frontend error: {message}");
    if let Ok(mut f) = fs::OpenOptions::new().create(true).append(true).open(&path) {
        let _ = writeln!(f, "--- unix time {secs}\n{message}");
    }
}

#[tauri::command]
fn restart_app(app: AppHandle) {
    app.restart();
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_sql::Builder::default().build())
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_fs::init())
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_http::init())
        .manage(OAuth::default())
        .setup(|app| {
            if let Ok(dir) = app.path().app_config_dir() {
                apply_pending_restore(&dir);
            }
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            oauth_listen,
            oauth_wait,
            oauth_cancel,
            secret_get,
            secret_set,
            secret_delete,
            restart_app,
            log_error
        ])
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}
