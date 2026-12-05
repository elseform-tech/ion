//! ion's desktop shell. It tells the UI where the daemon is (port and token from `daemon.json`), starts the daemon
//! when it isn't running and the shell can find it, and opens a few things for it: your mcp.json in your editor (that
//! one file), ion's memory folder and its files (nothing else in the data folder), sign-in pages in your browser, and
//! the system's folder picker; everything else goes through the daemon's WebSocket API.

mod app_update;
mod terminal;
mod update_restart;

use std::path::PathBuf;

#[derive(serde::Serialize, serde::Deserialize, Debug, PartialEq)]
pub struct DaemonInfo {
    pub port: u16,
    pub token: String,
}

/// ion's data folder, in the same order as `ionPaths()` in @ion/config:
/// `$ION_HOME/data`, else `$XDG_DATA_HOME/ion`, else `~/.local/share/ion`.
pub fn data_dir(env: impl Fn(&str) -> Option<String>) -> Option<PathBuf> {
    let set = |k: &str| env(k).filter(|v| !v.is_empty());
    if let Some(home) = set("ION_HOME") {
        return Some(PathBuf::from(home).join("data"));
    }
    if let Some(xdg) = set("XDG_DATA_HOME") {
        return Some(PathBuf::from(xdg).join("ion"));
    }
    set("HOME").map(|h| PathBuf::from(h).join(".local").join("share").join("ion"))
}

/// Your mcp.json, beside the config file, in the same order as `ionPaths()` / `mcpFileOf()` in @ion/config:
/// `$ION_HOME/mcp.json`, else `$XDG_CONFIG_HOME/ion/mcp.json`, else `~/.config/ion/mcp.json`.
pub fn mcp_file(env: impl Fn(&str) -> Option<String>) -> Option<PathBuf> {
    let set = |k: &str| env(k).filter(|v| !v.is_empty());
    if let Some(home) = set("ION_HOME") {
        return Some(PathBuf::from(home).join("mcp.json"));
    }
    let config = set("XDG_CONFIG_HOME")
        .map(PathBuf::from)
        .or_else(|| set("HOME").map(|h| PathBuf::from(h).join(".config")))?;
    Some(config.join("ion").join("mcp.json"))
}

/// ion's memory folder (Settings → Memory → Open memory folder), and each Markdown file in it (a row's Open):
/// `<data>/memory` and `<data>/memory/**/*.md`, nothing else there.
pub fn memory_paths(env: impl Fn(&str) -> Option<String>) -> Option<[PathBuf; 2]> {
    let dir = data_dir(env)?.join("memory");
    Some([dir.clone(), dir.join("**").join("*.md")])
}

/// The running daemon's port and token, or None when ion isn't running (no file, or one ion can't read).
pub fn read_daemon_info(dir: &std::path::Path) -> Option<DaemonInfo> {
    let text = std::fs::read_to_string(dir.join("daemon.json")).ok()?;
    serde_json::from_str(&text).ok()
}

/// The first letter of your account's name, for the rail's avatar ("Y" when there's none).
pub fn initial_of(name: Option<String>) -> String {
    name.and_then(|n| n.trim().chars().next())
        .map(|c| c.to_uppercase().collect())
        .unwrap_or_else(|| "Y".to_string())
}

/// The daemon this app starts when ion isn't running (Plan 21 audit, 2026-11-23: the app opened on "ion daemon
/// start"): `$ION_DAEMON_BIN`, else (a development build only) the one built beside this app in ion's repo
/// (`apps/daemon/dist/main.js`), when it's there; None otherwise (the app then shows the command).
pub fn daemon_script(
    env: impl Fn(&str) -> Option<String>,
    built: Option<&std::path::Path>,
) -> Option<PathBuf> {
    if let Some(bin) = env("ION_DAEMON_BIN").filter(|v| !v.is_empty()) {
        return Some(PathBuf::from(bin));
    }
    built.filter(|b| b.is_file()).map(|b| b.to_path_buf())
}

/// How the daemon is started: through your login shell, so it has your PATH (an app opened from the Finder gets a
/// short one, and the daemon finds your agents and `node` on it): `<shell> -l -c 'exec node "$0"' <script>`.
pub fn launch_args(
    env: impl Fn(&str) -> Option<String>,
    script: &std::path::Path,
) -> (String, Vec<String>) {
    let fallback = if cfg!(target_os = "linux") {
        "/bin/bash"
    } else {
        "/bin/zsh"
    };
    let shell = env("SHELL")
        .filter(|s| s.starts_with('/') && std::path::Path::new(s).is_file())
        .unwrap_or_else(|| fallback.to_string());
    let args = vec![
        "-l".into(),
        "-c".into(),
        "exec node \"$0\"".into(),
        script.display().to_string(),
    ];
    (shell, args)
}

/// The packaged runtime is resolved relative to Tauri's installed resource directory.
fn packaged_daemon(resources: &std::path::Path) -> Option<(PathBuf, PathBuf)> {
    let runtime = resources.join("ion-runtime");
    let node = runtime.join("node");
    let script = runtime.join("daemon/dist/main.js");
    (node.is_file() && script.is_file()).then_some((node, script))
}

/// Pass both absolute paths as arguments, never interpolate them into the login shell's source.
fn bundled_launch_args(
    env: impl Fn(&str) -> Option<String>,
    node: &std::path::Path,
    script: &std::path::Path,
) -> (String, Vec<String>) {
    let shell = launch_args(env, script).0;
    (
        shell,
        vec![
            "-l".into(),
            "-c".into(),
            "exec \"$0\" \"$1\"".into(),
            node.display().to_string(),
            script.display().to_string(),
        ],
    )
}

/// The daemon built in ion's repo, beside this app's source: a development build only (review of Plan 21 Task 2,
/// 2026-11-23: a release build must never run a file from where it was built).
#[cfg(debug_assertions)]
const BUILT_DAEMON: Option<&str> = Some(concat!(
    env!("CARGO_MANIFEST_DIR"),
    "/../../daemon/dist/main.js"
));
#[cfg(not(debug_assertions))]
const BUILT_DAEMON: Option<&str> = None;

/// The disposable update test owns a separate data folder, including across restart from Finder.
fn desktop_env(key: &str) -> Option<String> {
    #[cfg(feature = "update-smoke")]
    match key {
        "ION_HOME" => return Some(env!("ION_UPDATE_SMOKE_HOME").into()),
        "ION_AGENTS_HOME" => return Some(concat!(env!("ION_UPDATE_SMOKE_HOME"), "/agents").into()),
        "ION_ALLOW_FAKE" | "ION_TOUR" => return Some("1".into()),
        "USER" => return Some("Y".into()),
        _ => {}
    }
    #[cfg(debug_assertions)]
    if let Some(home) = option_env!("ION_PACKAGE_SMOKE_HOME") {
        match key {
            "ION_HOME" => return Some(home.into()),
            "ION_AGENTS_HOME" => {
                return Some(PathBuf::from(home).join("agents").display().to_string())
            }
            "ION_TOUR" => return Some("1".into()),
            "USER" => return Some("Y".into()),
            _ => {}
        }
    }
    #[cfg(debug_assertions)]
    if key == "ION_HOME" && option_env!("ION_PACKAGE_PREVIEW").is_some() {
        let home = std::env::var_os("XDG_DATA_HOME")
            .filter(|value| !value.is_empty())
            .map(PathBuf::from)
            .or_else(|| {
                std::env::var_os("HOME").map(|value| PathBuf::from(value).join(".local/share"))
            })?;
        return Some(home.join("ion-package-preview").display().to_string());
    }
    std::env::var(key).ok()
}

/// Starts the installed daemon in its own process group. An already-running daemon is left alone.
#[tauri::command]
fn start_daemon(app: tauri::AppHandle, update: tauri::State<'_, app_update::UpdateState>) -> bool {
    if update.engine_start_held() {
        return false;
    }
    use std::os::unix::process::CommandExt;
    use tauri::Manager;
    let env = desktop_env;
    let Some(data) = data_dir(env) else {
        return false;
    };
    let packed = app
        .path()
        .resource_dir()
        .ok()
        .and_then(|path| packaged_daemon(&path));
    let (shell, args, cli) = if let Some((node, script)) =
        packed.filter(|_| env("ION_DAEMON_BIN").filter(|p| !p.is_empty()).is_none())
    {
        let cli = node.with_file_name("cli").join("dist/index.js");
        let (shell, args) = bundled_launch_args(env, &node, &script);
        (shell, args, Some(cli))
    } else {
        let Some(script) = daemon_script(env, BUILT_DAEMON.map(std::path::Path::new)) else {
            return false;
        };
        let (shell, args) = launch_args(env, &script);
        (shell, args, None)
    };
    if std::fs::create_dir_all(&data).is_err() {
        return false;
    }
    let Ok(log) = std::fs::OpenOptions::new()
        .create(true)
        .append(true)
        .open(data.join("daemon.log"))
    else {
        return false;
    };
    let Ok(err) = log.try_clone() else {
        return false;
    };
    let mut command = std::process::Command::new(shell);
    if let Some(cli) = cli {
        command.env("ION_CLI_BIN", cli);
    }
    for key in ["ION_HOME", "ION_AGENTS_HOME", "ION_TOUR", "ION_ALLOW_FAKE"] {
        if let Some(value) = env(key) {
            command.env(key, value);
        }
    }
    let child = command
        .args(args)
        .stdin(std::process::Stdio::null())
        .stdout(log)
        .stderr(err)
        // Its own process group: closing the app doesn't stop ion.
        .process_group(0)
        .spawn();
    match child {
        Ok(mut child) => {
            // Reap while the window is open; dropping Child alone leaves exited engines as zombies.
            std::thread::spawn(move || {
                let _ = child.wait();
            });
            true
        }
        Err(_) => false,
    }
}

#[tauri::command]
fn user_initial() -> String {
    initial_of(desktop_env("USER"))
}

#[tauri::command]
fn daemon_info() -> Option<DaemonInfo> {
    read_daemon_info(&data_dir(desktop_env)?)
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_notification::init())
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_updater::Builder::new().build())
        .manage(app_update::UpdateState::default())
        .manage(terminal::TerminalState::default())
        .setup(|app| {
            // The window may open your mcp.json (Settings → Tools → Open config file) and ion's memory folder and
            // its files (Settings → Memory), nothing else.
            let env = desktop_env;
            let mut paths: Vec<PathBuf> = mcp_file(env).into_iter().collect();
            paths.extend(memory_paths(env).into_iter().flatten());
            if !paths.is_empty() {
                use tauri::Manager;
                let allow = paths
                    .iter()
                    .map(|p| serde_json::json!({ "path": p }))
                    .collect();
                app.add_capability(
                    tauri::ipc::CapabilityBuilder::new("ion-files")
                        .window("main")
                        .permission_scoped("opener:allow-open-path", allow, vec![]),
                )?;
            }
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            daemon_info,
            user_initial,
            start_daemon,
            app_update::check_app_update,
            app_update::install_app_update,
            app_update::restart_after_update,
            terminal::terminal_start,
            terminal::terminal_read,
            terminal::terminal_write,
            terminal::terminal_resize,
            terminal::terminal_close
        ])
        .run(tauri::generate_context!())
        .expect("ion couldn't open its window");
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::collections::HashMap;

    fn env(pairs: &[(&str, &str)]) -> impl Fn(&str) -> Option<String> {
        let m: HashMap<String, String> = pairs
            .iter()
            .map(|(k, v)| (k.to_string(), v.to_string()))
            .collect();
        move |k| m.get(k).cloned()
    }

    #[test]
    fn ion_home_wins_then_xdg_then_home() {
        let all = env(&[("ION_HOME", "/i"), ("XDG_DATA_HOME", "/x"), ("HOME", "/h")]);
        assert_eq!(data_dir(all), Some(PathBuf::from("/i/data")));
        assert_eq!(
            data_dir(env(&[("XDG_DATA_HOME", "/x"), ("HOME", "/h")])),
            Some(PathBuf::from("/x/ion"))
        );
        assert_eq!(
            data_dir(env(&[("HOME", "/h")])),
            Some(PathBuf::from("/h/.local/share/ion"))
        );
        assert_eq!(
            data_dir(env(&[("ION_HOME", ""), ("HOME", "/h")])),
            Some(PathBuf::from("/h/.local/share/ion"))
        );
    }

    #[test]
    fn mcp_file_is_beside_the_config_file() {
        let all = env(&[
            ("ION_HOME", "/i"),
            ("XDG_CONFIG_HOME", "/x"),
            ("HOME", "/h"),
        ]);
        assert_eq!(mcp_file(all), Some(PathBuf::from("/i/mcp.json")));
        assert_eq!(
            mcp_file(env(&[("XDG_CONFIG_HOME", "/x"), ("HOME", "/h")])),
            Some(PathBuf::from("/x/ion/mcp.json"))
        );
        assert_eq!(
            mcp_file(env(&[("HOME", "/h")])),
            Some(PathBuf::from("/h/.config/ion/mcp.json"))
        );
        assert_eq!(mcp_file(env(&[])), None);
    }

    #[test]
    fn memory_is_the_data_folders_memory_and_its_files() {
        let [dir, files] = memory_paths(env(&[("ION_HOME", "/i")])).unwrap();
        assert_eq!(dir, PathBuf::from("/i/data/memory"));
        // Task review, 2026-11-22: Markdown files only, not anything else in the folder.
        assert_eq!(files, PathBuf::from("/i/data/memory/**/*.md"));
        assert_eq!(memory_paths(env(&[])), None);
    }

    // Plan 21 audit, 2026-11-23: the app opened on "ion isn't running. Start it with: ion daemon start".
    #[test]
    fn starts_the_daemon_named_else_the_one_built_beside_it() {
        let built = std::env::temp_dir().join(format!("ion-built-{}.js", std::process::id()));
        let named = env(&[("ION_DAEMON_BIN", "/x/main.js")]);
        assert_eq!(
            daemon_script(named, Some(&built)),
            Some(PathBuf::from("/x/main.js"))
        );
        assert_eq!(daemon_script(env(&[]), Some(&built)), None);
        std::fs::write(&built, "").unwrap();
        assert_eq!(daemon_script(env(&[]), Some(&built)), Some(built.clone()));
        // A release build has none beside it (review of Plan 21 Task 2, 2026-11-23).
        assert_eq!(daemon_script(env(&[]), None), None);
        std::fs::remove_file(&built).unwrap();
    }

    #[test]
    fn starts_it_through_your_login_shell() {
        let script = PathBuf::from("/repo/apps/daemon/dist/main.js");
        let (shell, args) = launch_args(env(&[("SHELL", "/bin/bash")]), &script);
        assert_eq!(shell, "/bin/bash");
        assert_eq!(
            args,
            vec![
                "-l",
                "-c",
                "exec node \"$0\"",
                "/repo/apps/daemon/dist/main.js"
            ]
        );
        // Desktop preview review, 2026-12-04: Linux launchers may supply no usable login shell.
        let fallback = if cfg!(target_os = "linux") {
            "/bin/bash"
        } else {
            "/bin/zsh"
        };
        assert_eq!(launch_args(env(&[]), &script).0, fallback);
        assert_eq!(
            launch_args(env(&[("SHELL", "/not-installed/ion-shell")]), &script).0,
            fallback
        );
    }

    #[test]
    fn bundles_its_own_node_and_quotes_paths_through_the_login_shell() {
        let root = std::env::temp_dir().join(format!("ion bundle {}", std::process::id()));
        let runtime = root.join("ion-runtime");
        let node = runtime.join("node");
        let script = runtime.join("daemon/dist/main.js");
        std::fs::create_dir_all(script.parent().unwrap()).unwrap();
        std::fs::write(&script, "").unwrap();
        assert_eq!(packaged_daemon(&root), None);
        std::fs::write(&node, "").unwrap();
        assert_eq!(packaged_daemon(&root), Some((node.clone(), script.clone())));
        let (shell, args) = bundled_launch_args(env(&[("SHELL", "/bin/bash")]), &node, &script);
        assert_eq!(shell, "/bin/bash");
        assert_eq!(
            args,
            vec![
                "-l",
                "-c",
                "exec \"$0\" \"$1\"",
                node.to_str().unwrap(),
                script.to_str().unwrap()
            ]
        );
        std::fs::remove_dir_all(&root).unwrap();
    }

    #[test]
    fn initial_is_the_first_letter_or_y() {
        assert_eq!(initial_of(Some("justin".into())), "J");
        assert_eq!(initial_of(Some("".into())), "Y");
        assert_eq!(initial_of(None), "Y");
    }

    #[test]
    fn reads_port_and_token_and_ignores_the_rest() {
        let dir = std::env::temp_dir().join(format!("ion-desktop-test-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        assert_eq!(read_daemon_info(&dir), None);
        std::fs::write(
            dir.join("daemon.json"),
            r#"{"pid":1,"port":4100,"token":"t"}"#,
        )
        .unwrap();
        assert_eq!(
            read_daemon_info(&dir),
            Some(DaemonInfo {
                port: 4100,
                token: "t".into()
            })
        );
        std::fs::write(dir.join("daemon.json"), "nope").unwrap();
        assert_eq!(read_daemon_info(&dir), None);
    }
}
