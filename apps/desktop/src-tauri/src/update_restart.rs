//! Coordinate a local update with the authenticated daemon; never signal or kill it.
use serde::Deserialize;
use std::io::Error;
use std::path::Path;
use std::sync::atomic::{AtomicU32, Ordering};
use std::time::{Duration, Instant};

#[derive(Deserialize)]
struct Identity {
    pid: u32,
    port: u16,
    token: String,
}

const RETRY: Duration = Duration::from_millis(350);
const WAIT: &str = "Couldn't finish restarting ion. Try again";

pub async fn drain(data: &Path, accepted: &AtomicU32) -> Result<(), &'static str> {
    let pid = accepted.load(Ordering::Acquire);
    if pid != 0 {
        return wait_for_exit(pid).await;
    }
    let raw = match std::fs::read(data.join("daemon.json")) {
        Ok(raw) => raw,
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => return Ok(()),
        Err(_) => return Err(WAIT),
    };
    let id: Identity = serde_json::from_slice(&raw).map_err(|_| WAIT)?;
    if id.pid == 0 || id.pid > i32::MAX as u32 || id.port == 0 {
        return Err(WAIT);
    }
    ask_for_shutdown(&id, accepted).await?;
    wait_for_exit(id.pid).await
}

async fn ask_for_shutdown(id: &Identity, accepted: &AtomicU32) -> Result<(), &'static str> {
    let client = reqwest::Client::builder()
        .no_proxy()
        .redirect(reqwest::redirect::Policy::none())
        .timeout(Duration::from_secs(3))
        .build()
        .map_err(|_| WAIT)?;
    let url = format!("http://127.0.0.1:{}/desktop/update-restart", id.port);
    let deadline = Instant::now() + Duration::from_secs(120);
    loop {
        let response = client
            .post(&url)
            .header("Sec-WebSocket-Protocol", format!("ion.token.{}", id.token))
            .header("X-Ion-Pid", id.pid.to_string())
            .send()
            .await
            .map_err(|_| WAIT)?;
        match response.status().as_u16() {
            202 => {
                accepted.store(id.pid, Ordering::Release);
                return Ok(());
            }
            409 if Instant::now() < deadline => tokio::time::sleep(RETRY).await,
            409 => return Err("Work is still running. Try again when it's done"),
            404 => return Err("Close the old ion engine when work is done, then try again"),
            _ => return Err(WAIT),
        }
    }
}

async fn wait_for_exit(pid: u32) -> Result<(), &'static str> {
    let deadline = Instant::now() + Duration::from_secs(20);
    while !exited(pid) {
        if Instant::now() >= deadline {
            return Err(WAIT);
        }
        tokio::time::sleep(RETRY).await;
    }
    Ok(())
}

fn exited(pid: u32) -> bool {
    // A Linux orphan may be a zombie until its parent reaps it; it has already released all resources.
    #[cfg(target_os = "linux")]
    if let Ok(stat) = std::fs::read_to_string(format!("/proc/{pid}/stat")) {
        return stat
            .rsplit_once(") ")
            .is_some_and(|(_, fields)| fields.starts_with("Z ") || fields.starts_with("X "));
    }
    // Signal 0 sends no signal; only ESRCH proves the previously authenticated process is absent.
    let result = unsafe { libc::kill(pid as i32, 0) };
    result == -1 && Error::last_os_error().raw_os_error() == Some(libc::ESRCH)
}
