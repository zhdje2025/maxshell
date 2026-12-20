use maxshell::{
    Profile, files, load_profiles, save_profiles,
    terminal::{Event, Sessions},
};
use std::{path::PathBuf, sync::Arc};
use tauri::{Manager, State, ipc::Channel};

use tauri_plugin_dialog::{DialogExt, MessageDialogButtons};

type Registry<'a> = State<'a, Arc<Sessions>>;
type Reply<T> = Result<T, String>;

fn message(error: anyhow::Error) -> String {
    format!("{error:#}")
}

#[tauri::command]
fn profiles(path: State<'_, PathBuf>) -> Reply<Vec<Profile>> {
    load_profiles(&path).map_err(message)
}

#[tauri::command]
fn save(path: State<'_, PathBuf>, profiles: Vec<Profile>) -> Reply<()> {
    save_profiles(&path, &profiles).map_err(message)
}

#[tauri::command]
fn connect(
    sessions: Registry<'_>,
    id: String,
    profile: Option<Profile>,
    cols: u16,
    rows: u16,
    events: Channel<Event>,
) -> Reply<()> {
    sessions
        .inner()
        .open(id, profile.as_ref(), cols, rows, move |event| {
            events.send(event).is_ok()
        })
        .map_err(message)
}

#[tauri::command]
fn input(sessions: Registry<'_>, id: String, text: String) -> Reply<()> {
    sessions.write(&id, text).map_err(message)
}

#[tauri::command]
fn resize(sessions: Registry<'_>, id: String, cols: u16, rows: u16) -> Reply<()> {
    sessions.resize(&id, cols, rows).map_err(message)
}

#[tauri::command]
fn disconnect(sessions: Registry<'_>, id: String) {
    sessions.close(&id)
}

#[tauri::command]
async fn list(sessions: Registry<'_>, id: Option<String>, path: String) -> Reply<files::Listing> {
    let socket = id
        .map(|id| sessions.socket(&id))
        .transpose()
        .map_err(message)?;
    files::list(socket, &path).await.map_err(message)
}

#[tauri::command]
async fn mkdir(
    sessions: Registry<'_>,
    id: Option<String>,
    path: String,
    name: String,
) -> Reply<()> {
    let socket = id
        .map(|id| sessions.socket(&id))
        .transpose()
        .map_err(message)?;
    files::mkdir(socket, &path, &name).await.map_err(message)
}

#[tauri::command]
async fn transfer(
    sessions: Registry<'_>,
    id: String,
    upload: bool,
    local: String,
    remote: String,
    name: String,
    progress: Channel<(u64, u64)>,
) -> Reply<()> {
    let socket = sessions.socket(&id).map_err(message)?;
    files::transfer(socket, upload, &local, &remote, &name, |sent, total| {
        let _ = progress.send((sent, total));
    })
    .await
    .map_err(message)
}

// Keep editing shortcuts native but leave Cmd+W for the active terminal tab.
#[cfg(target_os = "macos")]
fn menu(app: &tauri::AppHandle) -> tauri::Result<tauri::menu::Menu<tauri::Wry>> {
    use tauri::menu::{MenuBuilder, SubmenuBuilder};
    let app_menu = SubmenuBuilder::new(app, "MaxShell")
        .about(None)
        .separator()
        .services()
        .separator()
        .hide()
        .hide_others()
        .separator()
        .quit()
        .build()?;
    let edit = SubmenuBuilder::new(app, "编辑")
        .undo()
        .redo()
        .separator()
        .cut()
        .copy()
        .paste()
        .select_all()
        .build()?;
    let window = SubmenuBuilder::new(app, "窗口")
        .minimize()
        .maximize()
        .fullscreen()
        .build()?;
    MenuBuilder::new(app)
        .items(&[&app_menu, &edit, &window])
        .build()
}

fn main() {
    let builder = tauri::Builder::default();
    #[cfg(target_os = "macos")]
    let builder = builder.menu(menu);
    builder
        .plugin(tauri_plugin_dialog::init())
        .manage(Arc::new(Sessions::default()))
        .setup(|app| {
            app.manage(app.path().app_config_dir()?.join("sessions.json"));
            Ok(())
        })
        .on_window_event(|window, event| {
            if let tauri::WindowEvent::CloseRequested { api, .. } = event
                && !window.state::<Arc<Sessions>>().is_empty()
            {
                api.prevent_close();
                let target = window.clone();
                window
                    .dialog()
                    .message("关闭窗口将结束所有终端并中断未完成的文件传输。")
                    .title("关闭 MaxShell？")
                    .buttons(MessageDialogButtons::OkCancelCustom(
                        "关闭窗口".into(),
                        "取消".into(),
                    ))
                    .show(move |confirmed| {
                        if confirmed {
                            target.state::<Arc<Sessions>>().close_all();
                            let _ = target.destroy();
                        }
                    });
            }
        })
        .on_page_load(|window, payload| {
            if payload.event() == tauri::webview::PageLoadEvent::Started {
                window.state::<Arc<Sessions>>().close_all();
            }
        })
        .invoke_handler(tauri::generate_handler![
            profiles, save, connect, input, resize, disconnect, list, mkdir, transfer
        ])
        .build(tauri::generate_context!())
        .expect("无法初始化 MaxShell")
        .run(|app, event| {
            if matches!(event, tauri::RunEvent::Exit) {
                app.state::<Arc<Sessions>>().close_all();
            }
        });
}
