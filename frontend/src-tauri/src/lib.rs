/// Show an exported file in Finder or Explorer. It only selects the file, never opens it.
#[tauri::command]
fn reveal(path: std::path::PathBuf) -> Result<(), String> {
    if !path.is_file() {
        return Err("That file isn't there any more.".into());
    }
    let mut command;
    if cfg!(target_os = "macos") {
        command = std::process::Command::new("open");
        command.arg("-R").arg(&path);
    } else if cfg!(target_os = "windows") {
        command = std::process::Command::new("explorer");
        command.arg("/select,").arg(&path);
    } else {
        command = std::process::Command::new("xdg-open");
        command.arg(path.parent().unwrap_or(&path));
    }
    command.spawn().map(drop).map_err(|e| e.to_string())
}

/// The built app starts the backend itself, from the project folder it was built in (this Mac only).
/// `dev.sh` starts its own. If the port is taken, `app.serve` waits for it.
fn start_backend(app: &tauri::App) -> Result<(), Box<dyn std::error::Error>> {
    use std::process::{Command, Stdio};
    use tauri::Manager;

    let backend = std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("../../backend");
    let python = backend.join(".venv/bin/python");
    if tauri::is_dev() || !python.is_file() {
        return Ok(());
    }
    let logs = app.path().app_log_dir()?;
    std::fs::create_dir_all(&logs)?;
    let path = logs.join("backend.log");
    if std::fs::metadata(&path).is_ok_and(|m| m.len() > 1_000_000) {
        std::fs::remove_file(&path)?;
    }
    // Appended: a backend still closing may be writing to it too.
    let log = std::fs::OpenOptions::new().create(true).append(true).open(path)?;
    let child = Command::new(python)
        .args(["-m", "app.serve"])
        .current_dir(backend)
        .stdin(Stdio::piped()) // closes when this process ends, which tells the backend to stop
        .stdout(log.try_clone()?)
        .stderr(log)
        .spawn()?;
    std::mem::forget(child); // dropping it would close that pipe now
    Ok(())
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_fs::init())
        .plugin(tauri_plugin_dialog::init())
        .invoke_handler(tauri::generate_handler![reveal])
        .setup(|app| {
            // Without it the window says it couldn't start and offers to retry; don't crash instead.
            if let Err(e) = start_backend(app) {
                eprintln!("Couldn't start the backend: {e}");
            }
            Ok(())
        })
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}
