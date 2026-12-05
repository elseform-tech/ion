//! The desktop's own interactive shell. Terminal bytes stay in a bounded queue and never enter chat events.

use portable_pty::{native_pty_system, Child, CommandBuilder, MasterPty, PtySize};
use std::collections::HashMap;
use std::io::{Read, Write};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::mpsc::{sync_channel, Receiver, RecvTimeoutError};
use std::sync::{Arc, Mutex};
use std::time::Duration;
use tauri::State;

const NO_WORKTREE: &str = "That chat has no workspace";
const NO_TERMINAL: &str = "Terminal is closed";
const START_FAILED: &str = "Couldn't start Terminal";
const CHUNK: usize = 8192;

type Input = Arc<Mutex<Box<dyn Write + Send>>>;
type Output = Arc<Mutex<Receiver<Vec<u8>>>>;

struct Session {
    master: Box<dyn MasterPty + Send>,
    input: Input,
    output: Output,
    child: Option<Box<dyn Child + Send + Sync>>,
}

impl Drop for Session {
    fn drop(&mut self) {
        if let Some(mut child) = self.child.take() {
            std::thread::spawn(move || {
                // Reap an exited shell as well as a shell closed by its tab.
                if child.try_wait().ok().flatten().is_none() {
                    let _ = child.kill();
                }
                let _ = child.wait();
            });
        }
    }
}

#[derive(Default)]
pub struct TerminalState {
    next_id: AtomicU64,
    sessions: Mutex<HashMap<u64, Option<Session>>>,
}

impl TerminalState {
    fn with<T>(&self, id: u64, read: impl FnOnce(&Session) -> T) -> Result<T, &'static str> {
        let sessions = self.sessions.lock().map_err(|_| NO_TERMINAL)?;
        let shell = sessions
            .get(&id)
            .and_then(Option::as_ref)
            .ok_or(NO_TERMINAL)?;
        Ok(read(shell))
    }

    fn reserve(&self) -> Result<u64, &'static str> {
        let mut sessions = self.sessions.lock().map_err(|_| START_FAILED)?;
        if sessions.len() >= 4 {
            return Err("Close a Terminal first");
        }
        let id = self.next_id.fetch_add(1, Ordering::Relaxed);
        sessions.insert(id, None);
        Ok(id)
    }
}

// The renderer supplies a chat ID, never a path or a shell command. Both the chat root and the
// worktrees folder must be ordinary directories at their own canonical locations.
fn chat_worktree(data: &Path, chat_id: &str) -> Result<PathBuf, &'static str> {
    let id = chat_id.strip_prefix("chat_").ok_or(NO_WORKTREE)?;
    if id.len() != 36 || !id.bytes().all(|b| b.is_ascii_hexdigit() || b == b'-') {
        return Err(NO_WORKTREE);
    }
    let root = data
        .canonicalize()
        .map_err(|_| NO_WORKTREE)?
        .join("worktrees");
    let path = root.join(chat_id);
    if path.canonicalize().ok().as_ref() != Some(&path) || !path.join(".git").is_file() {
        return Err(NO_WORKTREE);
    }
    Ok(path)
}

fn shell_command(path: &Path) -> CommandBuilder {
    let shell = crate::launch_args(crate::desktop_env, path).0;
    let mut command = CommandBuilder::new(shell);
    command.arg("-l");
    command.cwd(path);
    command.env_clear();
    for (key, value) in std::env::vars_os() {
        if key.to_str().is_some_and(|k| {
            matches!(
                k,
                "HOME" | "USER" | "LOGNAME" | "SHELL" | "PATH" | "LANG" | "TMPDIR"
            ) || k.starts_with("LC_")
        }) {
            command.env(key, value);
        }
    }
    command.env("TERM", "xterm-256color");
    command
}

fn size(rows: u16, cols: u16) -> Result<PtySize, &'static str> {
    if !(1..=1000).contains(&rows) || !(1..=1000).contains(&cols) {
        return Err("Invalid Terminal size");
    }
    Ok(PtySize {
        rows,
        cols,
        pixel_width: 0,
        pixel_height: 0,
    })
}

fn spawn(command: CommandBuilder, size: PtySize) -> Result<Session, &'static str> {
    let pair = native_pty_system()
        .openpty(size)
        .map_err(|_| START_FAILED)?;
    let mut reader = pair.master.try_clone_reader().map_err(|_| START_FAILED)?;
    let input = pair.master.take_writer().map_err(|_| START_FAILED)?;
    let child = pair
        .slave
        .spawn_command(command)
        .map_err(|_| START_FAILED)?;
    drop(pair.slave);
    let (send, receive) = sync_channel(8);
    std::thread::spawn(move || {
        let mut bytes = [0; CHUNK];
        while let Ok(count) = reader.read(&mut bytes) {
            if count == 0 || send.send(bytes[..count].to_vec()).is_err() {
                break;
            }
        }
    });
    Ok(Session {
        master: pair.master,
        input: Arc::new(Mutex::new(input)),
        output: Arc::new(Mutex::new(receive)),
        child: Some(child),
    })
}

#[tauri::command]
pub async fn terminal_start(
    chat_id: String,
    rows: u16,
    cols: u16,
    state: State<'_, TerminalState>,
) -> Result<u64, &'static str> {
    let data = crate::data_dir(crate::desktop_env).ok_or(NO_WORKTREE)?;
    let path = chat_worktree(&data, &chat_id)?;
    let bounds = size(rows, cols)?;
    let id = state.reserve()?;
    let shell = tauri::async_runtime::spawn_blocking(move || spawn(shell_command(&path), bounds))
        .await
        .unwrap_or(Err(START_FAILED));
    let mut sessions = state.sessions.lock().map_err(|_| START_FAILED)?;
    match shell {
        Ok(shell) => {
            *sessions.get_mut(&id).ok_or(NO_TERMINAL)? = Some(shell);
            Ok(id)
        }
        Err(error) => {
            sessions.remove(&id);
            Err(error)
        }
    }
}

#[tauri::command]
pub async fn terminal_read(
    id: u64,
    state: State<'_, TerminalState>,
) -> Result<Option<Vec<u8>>, &'static str> {
    let output = state.with(id, |shell| Arc::clone(&shell.output))?;
    tauri::async_runtime::spawn_blocking(move || {
        let output = output.lock().map_err(|_| NO_TERMINAL)?;
        Ok(match output.recv_timeout(Duration::from_secs(1)) {
            Ok(bytes) => Some(bytes),
            Err(RecvTimeoutError::Timeout) => Some(Vec::new()),
            Err(RecvTimeoutError::Disconnected) => None,
        })
    })
    .await
    .map_err(|_| NO_TERMINAL)?
}

#[tauri::command]
pub async fn terminal_write(
    id: u64,
    text: String,
    state: State<'_, TerminalState>,
) -> Result<(), &'static str> {
    if text.len() > 64 * 1024 {
        return Err("That paste is too large");
    }
    let input = state.with(id, |shell| Arc::clone(&shell.input))?;
    tauri::async_runtime::spawn_blocking(move || {
        input
            .lock()
            .map_err(|_| NO_TERMINAL)?
            .write_all(text.as_bytes())
            .map_err(|_| NO_TERMINAL)
    })
    .await
    .map_err(|_| NO_TERMINAL)?
}

#[tauri::command]
pub fn terminal_resize(
    id: u64,
    rows: u16,
    cols: u16,
    state: State<'_, TerminalState>,
) -> Result<(), &'static str> {
    let bounds = size(rows, cols)?;
    state
        .with(id, |shell| shell.master.resize(bounds))?
        .map_err(|_| NO_TERMINAL)
}

#[tauri::command]
pub fn terminal_close(id: u64, state: State<'_, TerminalState>) {
    if let Ok(mut sessions) = state.sessions.lock() {
        sessions.remove(&id);
    }
}

#[cfg(all(test, unix))]
mod tests {
    use super::*;

    // The user, 2026-12-05: the workspace panel must run a real interactive local terminal.
    #[test]
    fn exchanges_bytes_with_a_tty_in_the_chat_worktree() {
        let data = std::env::temp_dir().join(format!("ion-terminal-test-{}", std::process::id()));
        let chat = "chat_9d37b136-1348-41cd-a635-58438a275ac7";
        let path = data.join("worktrees").join(chat);
        std::fs::create_dir_all(&path).unwrap();
        std::fs::write(path.join(".git"), "fixture").unwrap();
        let cwd = chat_worktree(&data, chat).unwrap();
        let mut command = CommandBuilder::new("/bin/sh");
        command.cwd(&cwd);
        command.args([
            "-c",
            "test -t 0 && test -t 1 && read input && printf '%s:%s' \"$input\" \"$(pwd -P)\"",
        ]);
        let session = spawn(command, size(24, 80).unwrap()).unwrap();
        session
            .input
            .lock()
            .unwrap()
            .write_all(b"ION-PTY\n")
            .unwrap();
        let mut output = Vec::new();
        let receiver = session.output.lock().unwrap();
        while let Ok(bytes) = receiver.recv_timeout(Duration::from_secs(2)) {
            output.extend(bytes);
        }
        let output = String::from_utf8_lossy(&output);
        assert!(
            output.contains(&format!("ION-PTY:{}", cwd.display())),
            "{output}"
        );
        assert!(chat_worktree(&data, "../elsewhere").is_err());
        let alias = data.join("worktrees/chat_2f8f2f25-69f8-4423-9e45-9aa7fd32b8df");
        std::os::unix::fs::symlink(&path, alias).unwrap();
        assert!(chat_worktree(&data, "chat_2f8f2f25-69f8-4423-9e45-9aa7fd32b8df").is_err());
        std::fs::remove_dir_all(data).unwrap();
    }
}
