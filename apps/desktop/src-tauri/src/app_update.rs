//! The webview can request a version check or install, but cannot set the feed, public key, or comparison.
use serde::Serialize;
use std::sync::atomic::{AtomicU32, AtomicU8, Ordering};
use std::time::Duration;
use tauri::{ipc::Channel, AppHandle, State};
use tauri_plugin_updater::{Update, UpdaterExt};

#[cfg(not(feature = "update-smoke"))]
const FEED: &str = "https://github.com/elseform-tech/ion/releases/latest/download/latest.json";
#[cfg(feature = "update-smoke")]
const FEED: &str = env!("ION_UPDATE_SMOKE_URL");

#[cfg(all(feature = "update-smoke", not(debug_assertions)))]
compile_error!("The local update feed must not be built into release binaries");

#[cfg(feature = "update-smoke")]
fn smoke_cert() -> Result<reqwest::Certificate, String> {
    let endpoint: tauri::Url = FEED.parse().map_err(|_| "Invalid update test URL")?;
    if endpoint.scheme() != "https" || endpoint.host_str() != Some("127.0.0.1") {
        return Err("The update test feed must use loopback HTTPS".into());
    }
    reqwest::Certificate::from_pem(include_bytes!(env!("ION_UPDATE_SMOKE_CA")))
        .map_err(|_| "Invalid update test certificate".into())
}

const IDLE: u8 = 0;
const UPDATING: u8 = 1;
const READY: u8 = 2;
const RESTARTING: u8 = 3;

#[derive(Default)]
pub struct UpdateState(AtomicU8, AtomicU32);

impl UpdateState {
    pub fn engine_start_held(&self) -> bool {
        self.0.load(Ordering::Acquire) == RESTARTING || self.1.load(Ordering::Acquire) != 0
    }
}

#[derive(Clone, Serialize)]
#[serde(tag = "phase", rename_all = "lowercase")]
pub enum UpdateProgress {
    Download { percent: Option<u8> },
    Install,
}

fn percent(received: u64, total: Option<u64>) -> Option<u8> {
    let total = total.filter(|size| *size > 0)?;
    Some((u128::from(received.min(total)) * 100 / u128::from(total)) as u8)
}

async fn offered(app: &AppHandle) -> Result<Option<Update>, String> {
    // A native Linux package is updated by its package manager, not overwritten by the app.
    #[cfg(target_os = "linux")]
    if std::env::var_os("APPIMAGE").is_none() {
        return Ok(None);
    }
    let Some(key) = option_env!("ION_UPDATER_PUBLIC_KEY").filter(|key| !key.trim().is_empty())
    else {
        return Ok(None);
    };
    let failed = || "Couldn't check for an ion update".to_owned();
    let endpoint = FEED.parse().map_err(|_| failed())?;
    #[cfg(feature = "update-smoke")]
    let ca = smoke_cert()?;
    app.updater_builder()
        .pubkey(key.trim())
        .endpoints(vec![endpoint])
        .map_err(|_| failed())?
        .configure_client(move |client| {
            let client = client
                .https_only(true)
                .connect_timeout(Duration::from_secs(15))
                .read_timeout(Duration::from_secs(30));
            #[cfg(feature = "update-smoke")]
            let client = client
                .no_proxy()
                .redirect(reqwest::redirect::Policy::none())
                .tls_certs_only([ca.clone()]);
            client
        })
        .build()
        .map_err(|_| failed())?
        .check()
        .await
        .map_err(|_| failed())
}

#[tauri::command]
pub async fn check_app_update(app: AppHandle) -> Result<Option<String>, String> {
    Ok(offered(&app).await?.map(|update| update.version))
}

async fn install(
    app: &AppHandle,
    version: &str,
    progress: &Channel<UpdateProgress>,
) -> Result<(), String> {
    let update = offered(app)
        .await?
        .filter(|update| update.version == version)
        .ok_or("That ion update is no longer available")?;
    let mut received = 0_u64;
    let mut previous = None;
    update
        .download_and_install(
            |bytes, total| {
                received = received.saturating_add(bytes as u64);
                let next = percent(received, total);
                if next != previous {
                    previous = next;
                    let _ = progress.send(UpdateProgress::Download { percent: next });
                }
            },
            || {
                let _ = progress.send(UpdateProgress::Install);
            },
        )
        .await
        .map_err(|_| "Couldn't install the ion update".to_owned())
}

#[tauri::command]
pub async fn install_app_update(
    app: AppHandle,
    state: State<'_, UpdateState>,
    version: String,
    progress: Channel<UpdateProgress>,
) -> Result<(), String> {
    state
        .0
        .compare_exchange(IDLE, UPDATING, Ordering::AcqRel, Ordering::Acquire)
        .map_err(|_| "An ion update is already in progress or ready".to_owned())?;
    let result = install(&app, &version, &progress).await;
    state
        .0
        .store(if result.is_ok() { READY } else { IDLE }, Ordering::Release);
    result
}

#[tauri::command]
pub async fn restart_after_update(
    app: AppHandle,
    state: State<'_, UpdateState>,
) -> Result<(), String> {
    state
        .0
        .compare_exchange(READY, RESTARTING, Ordering::AcqRel, Ordering::Acquire)
        .map_err(|_| "No ion update is ready to restart")?;
    let result = match crate::data_dir(crate::desktop_env) {
        Some(dir) => crate::update_restart::drain(&dir, &state.1).await,
        None => Err("Couldn't find ion's data folder"),
    };
    if let Err(message) = result {
        state.0.store(READY, Ordering::Release);
        return Err(message.into());
    }
    app.request_restart();
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::percent;

    #[test]
    fn download_percentage_uses_total_bytes_without_guessing_or_overflowing() {
        assert_eq!(percent(0, Some(100)), Some(0));
        assert_eq!(percent(420, Some(1000)), Some(42));
        assert_eq!(percent(120, Some(100)), Some(100));
        assert_eq!(percent(u64::MAX, Some(u64::MAX)), Some(100));
        assert_eq!(percent(420, None), None);
        assert_eq!(percent(420, Some(0)), None);
    }
}
