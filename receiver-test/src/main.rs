// typeit receiver test: checks, on a work PC, that the real Receiver will run there. It is built the
// same way the Receiver will be (Tauri, Microsoft's compiler, on GitHub's Windows machines), so if
// antivirus accepts this, it should accept the Receiver too.
// Checks: it runs without admin rights; it can read the window in front; it can type into it, one
// character at a time, at several pauses between keys; the WebView2 runtime works (this window is
// one); and the page can reach the public linking service the phone will use (checked in ui/).
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

use serde::Serialize;
use std::{thread, time::{Duration, Instant}};

const TEST_CODE: &str = "SN-4471-ABCD-xyz-0987";
const PAUSES_MS: [u64; 4] = [5, 2, 1, 0];

#[derive(Serialize)]
struct Line { pause_ms: u64, took_ms: u128 }

#[derive(Serialize)]
struct Results {
    admin: bool,
    window_in_front: String,
    events_sent: u32,
    events_accepted: u32,
    lines: Vec<Line>,
    expected_text: String,
}

/// Waits `wait_s` seconds (time to click into Excel), then types TEST_CODE once per pause, each
/// followed by Enter, into whatever window is in front.
#[tauri::command]
async fn run_typing_test(wait_s: u64) -> Results {
    tauri::async_runtime::spawn_blocking(move || {
        thread::sleep(Duration::from_secs(wait_s));
        let mut keys = keyboard::Keys::default();
        let window_in_front = keyboard::window_in_front();
        let precise = keyboard::PreciseTiming::start();
        let mut lines = Vec::new();
        for pause_ms in PAUSES_MS {
            let start = Instant::now();
            keys.type_text(&format!("{pause_ms} ms: {TEST_CODE}"), pause_ms);
            keys.press_enter(pause_ms);
            lines.push(Line { pause_ms, took_ms: start.elapsed().as_millis() });
            thread::sleep(Duration::from_millis(300));
        }
        drop(precise);
        Results {
            admin: keyboard::is_admin(),
            window_in_front,
            events_sent: keys.sent,
            events_accepted: keys.accepted,
            lines,
            expected_text: PAUSES_MS.iter().map(|p| format!("{p} ms: {TEST_CODE}")).collect::<Vec<_>>().join("\n"),
        }
    })
    .await
    .expect("typing test thread")
}

#[tauri::command]
fn webview_version() -> String {
    tauri::webview_version().unwrap_or_else(|e| format!("not found ({e})"))
}

fn main() {
    tauri::Builder::default()
        .invoke_handler(tauri::generate_handler![run_typing_test, webview_version])
        .run(tauri::generate_context!())
        .expect("error while running typeit receiver test");
}

#[cfg(windows)]
mod keyboard {
    use std::{mem::size_of, thread, time::Duration};
    use windows_sys::Win32::{
        Foundation::{CloseHandle, HANDLE},
        Media::{timeBeginPeriod, timeEndPeriod},
        Security::{GetTokenInformation, TokenElevation, TOKEN_ELEVATION, TOKEN_QUERY},
        System::Threading::{GetCurrentProcess, OpenProcessToken},
        UI::Input::KeyboardAndMouse::{
            SendInput, INPUT, INPUT_0, INPUT_KEYBOARD, KEYBDINPUT, KEYEVENTF_KEYUP, KEYEVENTF_UNICODE, VK_RETURN,
        },
        UI::WindowsAndMessaging::{GetForegroundWindow, GetWindowTextW},
    };

    /// Sends key events one at a time: some programs (Windows 11 Notepad) drop a burst sent all at once.
    #[derive(Default)]
    pub struct Keys { pub sent: u32, pub accepted: u32 }

    impl Keys {
        fn send(&mut self, vk: u16, scan: u16, flags: u32, pause_ms: u64) {
            let input = INPUT {
                r#type: INPUT_KEYBOARD,
                Anonymous: INPUT_0 { ki: KEYBDINPUT { wVk: vk, wScan: scan, dwFlags: flags, time: 0, dwExtraInfo: 0 } },
            };
            self.sent += 1;
            self.accepted += unsafe { SendInput(1, &input, size_of::<INPUT>() as i32) };
            if pause_ms > 0 { thread::sleep(Duration::from_millis(pause_ms)); }
        }

        /// Each character sent as itself, not as a key press, so Caps Lock and the keyboard layout
        /// can't change it ("ABC" never arrives as "abc").
        pub fn type_text(&mut self, text: &str, pause_ms: u64) {
            for unit in text.encode_utf16() {
                self.send(0, unit, KEYEVENTF_UNICODE, pause_ms);
                self.send(0, unit, KEYEVENTF_UNICODE | KEYEVENTF_KEYUP, pause_ms);
            }
        }

        pub fn press_enter(&mut self, pause_ms: u64) {
            self.send(VK_RETURN, 0, 0, pause_ms);
            self.send(VK_RETURN, 0, KEYEVENTF_KEYUP, pause_ms);
        }
    }

    /// Without this, Windows rounds every short pause up to about 15 ms.
    pub struct PreciseTiming;
    impl PreciseTiming {
        pub fn start() -> Self { unsafe { timeBeginPeriod(1) }; PreciseTiming }
    }
    impl Drop for PreciseTiming {
        fn drop(&mut self) { unsafe { timeEndPeriod(1) }; }
    }

    pub fn window_in_front() -> String {
        let mut buf = [0u16; 256];
        let n = unsafe { GetWindowTextW(GetForegroundWindow(), buf.as_mut_ptr(), buf.len() as i32) };
        if n > 0 { String::from_utf16_lossy(&buf[..n as usize]) } else { "(no title)".into() }
    }

    pub fn is_admin() -> bool {
        unsafe {
            let mut token: HANDLE = std::ptr::null_mut();
            if OpenProcessToken(GetCurrentProcess(), TOKEN_QUERY, &mut token) == 0 { return false; }
            let mut elevation = TOKEN_ELEVATION { TokenIsElevated: 0 };
            let mut size = 0u32;
            let ok = GetTokenInformation(token, TokenElevation, &mut elevation as *mut _ as *mut _, size_of::<TOKEN_ELEVATION>() as u32, &mut size);
            CloseHandle(token);
            ok != 0 && elevation.TokenIsElevated != 0
        }
    }
}

/// Typing only exists on Windows; elsewhere the test builds but types nothing.
#[cfg(not(windows))]
mod keyboard {
    #[derive(Default)]
    pub struct Keys { pub sent: u32, pub accepted: u32 }
    impl Keys {
        pub fn type_text(&mut self, _: &str, _: u64) {}
        pub fn press_enter(&mut self, _: u64) {}
    }
    pub struct PreciseTiming;
    impl PreciseTiming { pub fn start() -> Self { PreciseTiming } }
    pub fn window_in_front() -> String { "(not Windows)".into() }
    pub fn is_admin() -> bool { false }
}
