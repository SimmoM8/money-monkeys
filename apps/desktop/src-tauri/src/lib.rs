fn validate_bank_consent(url: &str) -> Result<tauri::Url, String> {
    let parsed = tauri::Url::parse(url).map_err(|_| "Invalid bank URL".to_string())?;
    if parsed.scheme() != "https" || !matches!(parsed.host_str(), Some("auth.enablebanking.com" | "tilisy.enablebanking.com"))
        || parsed.port().is_some() || !parsed.username().is_empty() || parsed.password().is_some() {
        return Err("Invalid bank URL".to_string());
    }
    Ok(parsed)
}

#[tauri::command]
fn open_bank_consent(url: String) -> Result<(), String> {
    let parsed = validate_bank_consent(&url)?;
    #[cfg(target_os = "macos")]
    {
        std::process::Command::new("/usr/bin/open").arg(parsed.as_str()).spawn()
            .map_err(|_| "Could not open browser".to_string())?;
        Ok(())
    }
    #[cfg(not(target_os = "macos"))]
    {
        let _ = parsed;
        Err("External consent is supported on macOS".to_string())
    }
}

pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_deep_link::init())
        .plugin(tauri_plugin_updater::Builder::new().build())
        .plugin(tauri_plugin_process::init())
        .invoke_handler(tauri::generate_handler![open_bank_consent])
        .run(tauri::generate_context!())
        .expect("error while running Money Monkeys");
}

#[cfg(test)]
mod tests {
    use super::validate_bank_consent;

    #[test]
    fn exact_consent_origins_only() {
        for url in [
            "https://auth.enablebanking.com/start",
            "https://tilisy.enablebanking.com/start?state=synthetic",
            "https://tilisy.enablebanking.com:443/start",
        ] {
            assert!(validate_bank_consent(url).is_ok(), "{url}");
        }
        for url in [
            "http://tilisy.enablebanking.com",
            "https://tilisy.enablebanking.com:444",
            "https://tilisy.enablebanking.com.example.invalid",
            "https://other.enablebanking.com",
            "https://user@tilisy.enablebanking.com",
            "https://auth.enablebanking.com@evil.example",
            "javascript:alert(1)",
        ] {
            assert!(validate_bank_consent(url).is_err(), "{url}");
        }
    }
}
