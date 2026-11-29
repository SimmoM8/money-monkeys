#[tauri::command]
fn open_bank_consent(url: String) -> Result<(), String> {
    let parsed = tauri::Url::parse(&url).map_err(|_| "Invalid bank URL".to_string())?;
    if parsed.scheme() != "https" || parsed.host_str() != Some("auth.enablebanking.com")
        || parsed.port().is_some() || !parsed.username().is_empty() || parsed.password().is_some() {
        return Err("Invalid bank URL".to_string());
    }
    #[cfg(target_os = "macos")]
    {
        std::process::Command::new("/usr/bin/open").arg(parsed.as_str()).spawn()
            .map_err(|_| "Could not open browser".to_string())?;
        Ok(())
    }
    #[cfg(not(target_os = "macos"))]
    Err("External consent is supported on macOS".to_string())
}

pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_deep_link::init())
        .invoke_handler(tauri::generate_handler![open_bank_consent])
        .run(tauri::generate_context!())
        .expect("error while running Money Monkeys");
}
