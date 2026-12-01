// typeit, the Receiver (see CONTEXT.md and docs/adr/0001): a small Windows program that types each
// Entry the phone sends into the window in front, as a USB barcode scanner would. Runs without admin
// rights. Its window (web/receiver.html) runs the Link; this side types, reads the window in front,
// keeps the Receiver's address and secret, shows the icon by the clock, and starts with Windows.
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

use serde::Serialize;
use std::{fs, sync::Mutex};
use tauri::{
    image::Image,
    menu::{Menu, MenuItem},
    tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent},
    AppHandle, Manager, WindowEvent,
};
use tauri_plugin_autostart::{MacosLauncher, ManagerExt};

/// Pause after each key event. Tested on Windows 11: at 2 ms and less, Notepad typed wrong characters;
/// 5 ms was the fastest that typed correctly; 10 ms leaves a margin (about 0.4 s for 20 characters).
const KEY_PAUSE_MS: u64 = 10;
const HIDDEN_ARG: &str = "--hidden"; // started with Windows: stay by the clock, no window
const TRAY_ID: &str = "typeit";

/// Entries are typed one at a time, never interleaved.
static TYPING: Mutex<()> = Mutex::new(());

#[derive(Serialize)]
struct WindowInFront {
    hwnd: i64,
    title: String,
    app: String,
    own: bool,
    elevated: bool,
    locked: bool,
}

#[tauri::command]
fn window_in_front() -> WindowInFront {
    keyboard::window_in_front()
}

/// Types one Entry, then its After-key ("enter", "tab" or "none").
#[tauri::command]
async fn type_entry(text: String, after_key: String) -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(move || {
        let _one_at_a_time = TYPING.lock().unwrap_or_else(|e| e.into_inner());
        keyboard::type_entry(&text, &after_key, KEY_PAUSE_MS)
    })
    .await
    .map_err(|e| e.to_string())?
}

/// Undo on PC: Ctrl+Z.
#[tauri::command]
async fn press_undo() -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(|| {
        let _one_at_a_time = TYPING.lock().unwrap_or_else(|e| e.into_inner());
        keyboard::press_undo(KEY_PAUSE_MS)
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
fn computer_name() -> String {
    std::env::var("COMPUTERNAME").unwrap_or_else(|_| "This PC".into())
}

/// The Receiver's address, secret and name, kept in the user's own settings folder.
#[tauri::command]
fn load_receiver(app: AppHandle) -> Option<serde_json::Value> {
    let path = app.path().app_config_dir().ok()?.join("receiver.json");
    serde_json::from_str(&fs::read_to_string(path).ok()?).ok()
}

#[tauri::command]
fn save_receiver(app: AppHandle, receiver: serde_json::Value) -> Result<(), String> {
    let dir = app.path().app_config_dir().map_err(|e| e.to_string())?;
    fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    let text = serde_json::to_string_pretty(&receiver).map_err(|e| e.to_string())?;
    let temp = dir.join("receiver.json.new");
    fs::write(&temp, text).map_err(|e| e.to_string())?;
    fs::rename(&temp, dir.join("receiver.json")).map_err(|e| e.to_string())
}

/// Green icon by the clock while a phone is linked, grey otherwise.
#[tauri::command]
fn set_linked(app: AppHandle, linked: bool) -> Result<(), String> {
    let tray = app.tray_by_id(TRAY_ID).ok_or("no tray icon")?;
    let (icon, tip): (&[u8], &str) = if linked {
        (include_bytes!("../icons/tray-linked.png"), "typeit: phone linked")
    } else {
        (include_bytes!("../icons/tray-waiting.png"), "typeit: no phone linked")
    };
    tray.set_icon(Some(Image::from_bytes(icon).map_err(|e| e.to_string())?)).map_err(|e| e.to_string())?;
    tray.set_tooltip(Some(tip)).map_err(|e| e.to_string())
}

/// Start with Windows: an entry under the user's own Run key, so no admin rights are needed.
#[tauri::command]
fn autostart_enabled(app: AppHandle) -> Result<bool, String> {
    app.autolaunch().is_enabled().map_err(|e| e.to_string())
}

#[tauri::command]
fn set_autostart(app: AppHandle, on: bool) -> Result<(), String> {
    let launcher = app.autolaunch();
    if on { launcher.enable() } else { launcher.disable() }.map_err(|e| e.to_string())
}

/// The links at the bottom of the window open in the PC's own browser. Only these two addresses.
#[tauri::command]
fn open_page(page: String) {
    match page.as_str() {
        "help" => keyboard::open_in_browser("https://jdlee77.github.io/typeit/web/help.html"),
        "credit" => keyboard::open_in_browser("https://jdlee77.github.io/"),
        _ => {}
    }
}

fn show_window(app: &AppHandle) {
    if let Some(window) = app.get_webview_window("main") {
        let _ = window.unminimize();
        let _ = window.show();
        let _ = window.set_focus();
    }
}

fn main() {
    tauri::Builder::default()
        // A second copy (double-clicking typeit again) just shows this one's window.
        .plugin(tauri_plugin_single_instance::init(|app, _args, _cwd| show_window(app)))
        .plugin(tauri_plugin_autostart::init(MacosLauncher::LaunchAgent, Some(vec![HIDDEN_ARG])))
        .invoke_handler(tauri::generate_handler![
            window_in_front, type_entry, press_undo, computer_name, load_receiver, save_receiver,
            set_linked, autostart_enabled, set_autostart, open_page
        ])
        .setup(|app| {
            let open = MenuItem::with_id(app, "open", "Open typeit", true, None::<&str>)?;
            let quit = MenuItem::with_id(app, "quit", "Quit typeit", true, None::<&str>)?;
            let menu = Menu::with_items(app, &[&open, &quit])?;
            TrayIconBuilder::with_id(TRAY_ID)
                .icon(Image::from_bytes(include_bytes!("../icons/tray-waiting.png"))?)
                .tooltip("typeit: no phone linked")
                .menu(&menu)
                .show_menu_on_left_click(false)
                .on_menu_event(|app, event| match event.id.as_ref() {
                    "open" => show_window(app),
                    "quit" => app.exit(0),
                    _ => {}
                })
                .on_tray_icon_event(|tray, event| {
                    if let TrayIconEvent::Click { button: MouseButton::Left, button_state: MouseButtonState::Up, .. } = event {
                        show_window(tray.app_handle());
                    }
                })
                .build(app)?;
            if !std::env::args().any(|a| a == HIDDEN_ARG) {
                show_window(app.handle());
            }
            Ok(())
        })
        // Closing the window keeps typeit running by the clock; Quit is in the icon's menu.
        .on_window_event(|window, event| {
            if let WindowEvent::CloseRequested { api, .. } = event {
                api.prevent_close();
                let _ = window.hide();
            }
        })
        .run(tauri::generate_context!())
        .expect("error while running typeit");
}

#[cfg(windows)]
mod keyboard {
    use super::WindowInFront;
    use std::{mem::size_of, thread, time::Duration};
    use windows_sys::Win32::{
        Foundation::{CloseHandle, HANDLE},
        Media::{timeBeginPeriod, timeEndPeriod},
        Security::{GetTokenInformation, TokenElevation, TOKEN_ELEVATION, TOKEN_QUERY},
        System::StationsAndDesktops::{CloseDesktop, OpenInputDesktop, DESKTOP_SWITCHDESKTOP},
        System::Threading::{
            GetCurrentProcess, GetCurrentProcessId, OpenProcess, OpenProcessToken, QueryFullProcessImageNameW,
            PROCESS_QUERY_LIMITED_INFORMATION,
        },
        UI::Input::KeyboardAndMouse::{
            SendInput, INPUT, INPUT_0, INPUT_KEYBOARD, KEYBDINPUT, KEYEVENTF_KEYUP, KEYEVENTF_UNICODE, VK_CONTROL, VK_RETURN,
            VK_TAB,
        },
        UI::Shell::ShellExecuteW,
        UI::WindowsAndMessaging::{GetForegroundWindow, GetWindowTextW, GetWindowThreadProcessId, SW_SHOWNORMAL},
    };

    pub fn open_in_browser(url: &str) {
        let wide = |s: &str| s.encode_utf16().chain(Some(0)).collect::<Vec<u16>>();
        let (verb, target) = (wide("open"), wide(url));
        unsafe { ShellExecuteW(std::ptr::null_mut(), verb.as_ptr(), target.as_ptr(), std::ptr::null(), std::ptr::null(), SW_SHOWNORMAL) };
    }

    struct Keys { pause_ms: u64, sent: u32, accepted: u32 }

    impl Keys {
        fn send(&mut self, vk: u16, scan: u16, flags: u32) {
            let input = INPUT {
                r#type: INPUT_KEYBOARD,
                Anonymous: INPUT_0 { ki: KEYBDINPUT { wVk: vk, wScan: scan, dwFlags: flags, time: 0, dwExtraInfo: 0 } },
            };
            self.sent += 1;
            self.accepted += unsafe { SendInput(1, &input, size_of::<INPUT>() as i32) };
            thread::sleep(Duration::from_millis(self.pause_ms));
        }
        fn press(&mut self, vk: u16) { self.send(vk, 0, 0); self.send(vk, 0, KEYEVENTF_KEYUP); }
        fn result(&self) -> Result<(), String> {
            if self.accepted == self.sent { Ok(()) } else { Err(format!("Windows refused {} of {} key presses.", self.sent - self.accepted, self.sent)) }
        }
    }

    /// Without this, Windows rounds every short pause up to about 15 ms.
    struct PreciseTiming;
    impl PreciseTiming { fn start() -> Self { unsafe { timeBeginPeriod(1) }; PreciseTiming } }
    impl Drop for PreciseTiming { fn drop(&mut self) { unsafe { timeEndPeriod(1) }; } }

    /// Each character sent as itself, not as a key press, so Caps Lock and the keyboard layout can't
    /// change it. Invisible control characters are never typed.
    pub fn type_entry(text: &str, after_key: &str, pause_ms: u64) -> Result<(), String> {
        let _precise = PreciseTiming::start();
        let mut keys = Keys { pause_ms, sent: 0, accepted: 0 };
        for unit in text.encode_utf16().filter(|&u| u >= 0x20 && u != 0x7f) {
            keys.send(0, unit, KEYEVENTF_UNICODE);
            keys.send(0, unit, KEYEVENTF_UNICODE | KEYEVENTF_KEYUP);
        }
        match after_key {
            "enter" => keys.press(VK_RETURN),
            "tab" => keys.press(VK_TAB),
            _ => {}
        }
        keys.result()
    }

    pub fn press_undo(pause_ms: u64) -> Result<(), String> {
        let _precise = PreciseTiming::start();
        let mut keys = Keys { pause_ms, sent: 0, accepted: 0 };
        keys.send(VK_CONTROL, 0, 0);
        keys.press(b'Z' as u16);
        keys.send(VK_CONTROL, 0, KEYEVENTF_KEYUP);
        keys.result()
    }

    pub fn window_in_front() -> WindowInFront {
        unsafe {
            let locked = {
                let desktop = OpenInputDesktop(0, 0, DESKTOP_SWITCHDESKTOP);
                if desktop.is_null() { true } else { CloseDesktop(desktop); false }
            };
            let hwnd = GetForegroundWindow();
            let mut title = [0u16; 512];
            let n = if hwnd.is_null() { 0 } else { GetWindowTextW(hwnd, title.as_mut_ptr(), title.len() as i32) };
            let mut pid = 0u32;
            if !hwnd.is_null() { GetWindowThreadProcessId(hwnd, &mut pid); }
            let (app, elevated) = process_info(pid);
            WindowInFront {
                hwnd: hwnd as i64,
                title: String::from_utf16_lossy(&title[..n.max(0) as usize]),
                app,
                own: pid != 0 && pid == GetCurrentProcessId(),
                elevated: elevated && !is_elevated(GetCurrentProcess()),
                locked,
            }
        }
    }

    /// The program file's name ("EXCEL.EXE") and whether it runs as administrator.
    unsafe fn process_info(pid: u32) -> (String, bool) {
        if pid == 0 { return (String::new(), false); }
        let process = OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, 0, pid);
        if process.is_null() { return (String::new(), false); }
        let mut path = [0u16; 1024];
        let mut len = path.len() as u32;
        let name = if QueryFullProcessImageNameW(process, 0, path.as_mut_ptr(), &mut len) != 0 {
            let full = String::from_utf16_lossy(&path[..len as usize]);
            full.rsplit('\\').next().unwrap_or_default().to_string()
        } else {
            String::new()
        };
        let elevated = is_elevated(process);
        CloseHandle(process);
        (name, elevated)
    }

    unsafe fn is_elevated(process: HANDLE) -> bool {
        let mut token: HANDLE = std::ptr::null_mut();
        if OpenProcessToken(process, TOKEN_QUERY, &mut token) == 0 { return false; }
        let mut elevation = TOKEN_ELEVATION { TokenIsElevated: 0 };
        let mut size = 0u32;
        let ok = GetTokenInformation(token, TokenElevation, &mut elevation as *mut _ as *mut _, size_of::<TOKEN_ELEVATION>() as u32, &mut size);
        CloseHandle(token);
        ok != 0 && elevation.TokenIsElevated != 0
    }
}

/// The Receiver only types on Windows; elsewhere it builds (for checking) but types nothing.
#[cfg(not(windows))]
mod keyboard {
    use super::WindowInFront;
    pub fn type_entry(_: &str, _: &str, _: u64) -> Result<(), String> { Err("typeit only types on Windows.".into()) }
    pub fn press_undo(_: u64) -> Result<(), String> { Err("typeit only types on Windows.".into()) }
    pub fn open_in_browser(_: &str) {}
    pub fn window_in_front() -> WindowInFront {
        WindowInFront { hwnd: 0, title: String::new(), app: String::new(), own: false, elevated: false, locked: false }
    }
}
