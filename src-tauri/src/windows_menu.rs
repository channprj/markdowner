//! Windows-only auto-hide for the native File / Edit / View menu bar.
//! macOS keeps the always-visible menu.

#![cfg(windows)]

use std::sync::{
    Mutex, OnceLock,
    atomic::{AtomicBool, AtomicU64, Ordering},
};
use std::time::{SystemTime, UNIX_EPOCH};

use tauri::{AppHandle, Manager, Runtime, WebviewWindow};
use windows_sys::Win32::Foundation::{HWND, LPARAM, LRESULT, WPARAM};
use windows_sys::Win32::System::Threading::GetCurrentThreadId;
use windows_sys::Win32::UI::Input::KeyboardAndMouse::{VK_ESCAPE, VK_LMENU, VK_MENU, VK_RMENU};
use windows_sys::Win32::UI::WindowsAndMessaging::{
    CallNextHookEx, DrawMenuBar, PostMessageW, SetWindowPos, SetWindowsHookExW, UnhookWindowsHookEx,
    HC_ACTION, HHOOK, SWP_FRAMECHANGED, SWP_NOMOVE, SWP_NOSIZE, SWP_NOZORDER, WH_KEYBOARD,
    WM_SYSCOMMAND,
};

static APP: OnceLock<AppHandle> = OnceLock::new();
static HOOK: Mutex<isize> = Mutex::new(0);
static ALT_DOWN: AtomicBool = AtomicBool::new(false);
static ALT_CHORD: AtomicBool = AtomicBool::new(false);
static LAST_TOGGLE_MS: AtomicU64 = AtomicU64::new(0);

const SC_KEYMENU: usize = 0xF100;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum AltMenuAction {
    None,
    ToggleBar,
    OpenMenu(char),
    HideBar,
}

#[derive(Debug, Default)]
pub struct AltMenuTracker {
    alt_down: bool,
    chord: bool,
}

impl AltMenuTracker {
    pub fn on_key_down(&mut self, vk: u16, menu_visible: bool) -> AltMenuAction {
        if is_alt(vk) {
            self.alt_down = true;
            self.chord = false;
            return AltMenuAction::None;
        }
        if self.alt_down {
            self.chord = true;
            if let Some(letter) = menu_letter(vk) {
                return AltMenuAction::OpenMenu(letter);
            }
            return AltMenuAction::None;
        }
        if vk == VK_ESCAPE && menu_visible {
            return AltMenuAction::HideBar;
        }
        AltMenuAction::None
    }

    pub fn on_key_up(&mut self, vk: u16) -> AltMenuAction {
        if !is_alt(vk) {
            return AltMenuAction::None;
        }
        let action = if self.alt_down && !self.chord {
            AltMenuAction::ToggleBar
        } else {
            AltMenuAction::None
        };
        self.alt_down = false;
        self.chord = false;
        action
    }
}

fn is_alt(vk: u16) -> bool {
    vk == VK_MENU || vk == VK_LMENU || vk == VK_RMENU
}

fn menu_letter(vk: u16) -> Option<char> {
    match vk {
        0x46 => Some('F'),
        0x45 => Some('E'),
        0x56 => Some('V'),
        _ => None,
    }
}

pub fn install(app: &AppHandle) {
    let _ = APP.set(app.clone());
    hide_all_menus(app);
    if let Some(window) = app.get_webview_window("main") {
        let _ = window.run_on_main_thread(install_hook);
    } else {
        install_hook();
    }
}

pub fn hide_all_menus<R: Runtime>(app: &AppHandle<R>) {
    for window in app.webview_windows().values() {
        hide_window_menu(window);
    }
}

pub fn hide_window_menu<R: Runtime>(window: &WebviewWindow<R>) {
    let _ = window.hide_menu();
}

pub fn hide_focused_menu<R: Runtime>(app: &AppHandle<R>) {
    if let Some(window) = focused_window(app) {
        hide_window_menu(&window);
    } else {
        hide_all_menus(app);
    }
}

fn focused_window<R: Runtime>(app: &AppHandle<R>) -> Option<WebviewWindow<R>> {
    app.webview_windows()
        .into_values()
        .find(|window| window.is_focused().unwrap_or(false))
        .or_else(|| app.get_webview_window("main"))
}

fn now_ms() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|duration| duration.as_millis() as u64)
        .unwrap_or(0)
}

fn toggle_focused_menu(app: &AppHandle) {
    let now = now_ms();
    let previous = LAST_TOGGLE_MS.swap(now, Ordering::SeqCst);
    if now.saturating_sub(previous) < 400 {
        return;
    }
    let Some(window) = focused_window(app) else {
        return;
    };
    if window.is_menu_visible().unwrap_or(false) {
        hide_window_menu(&window);
        return;
    }
    let _ = window.show_menu();
    redraw_menu_bar(&window);
}

fn open_focused_menu(app: &AppHandle, letter: char) {
    let Some(window) = focused_window(app) else {
        return;
    };
    let _ = window.show_menu();
    redraw_menu_bar(&window);
    post_menu_key(&window, letter as usize);
}

fn redraw_menu_bar<R: Runtime>(window: &WebviewWindow<R>) {
    if let Ok(hwnd) = window.hwnd() {
        unsafe {
            DrawMenuBar(hwnd.0 as HWND);
            SetWindowPos(
                hwnd.0 as HWND,
                std::ptr::null_mut(),
                0,
                0,
                0,
                0,
                SWP_NOMOVE | SWP_NOSIZE | SWP_NOZORDER | SWP_FRAMECHANGED,
            );
        }
    }
}

fn install_hook() {
    let mut hook = HOOK.lock().expect("windows menu hook mutex");
    if *hook != 0 {
        return;
    }
    let handle = unsafe {
        SetWindowsHookExW(
            WH_KEYBOARD,
            Some(keyboard_proc),
            std::ptr::null_mut(),
            GetCurrentThreadId(),
        )
    };
    *hook = handle as isize;
}

fn dispatch_action(action: AltMenuAction) {
    let Some(app) = APP.get().cloned() else {
        return;
    };
    std::thread::spawn(move || match action {
        AltMenuAction::None => {}
        AltMenuAction::HideBar => hide_focused_menu(&app),
        AltMenuAction::ToggleBar => toggle_focused_menu(&app),
        AltMenuAction::OpenMenu(letter) => open_focused_menu(&app, letter),
    });
}

unsafe extern "system" fn keyboard_proc(code: i32, wparam: WPARAM, lparam: LPARAM) -> LRESULT {
    if code == HC_ACTION as i32 {
        let vk = wparam as u16;
        let key_up = (lparam as u32 & 0x8000_0000) != 0;
        let menu_visible = APP
            .get()
            .and_then(focused_window)
            .and_then(|window| window.is_menu_visible().ok())
            .unwrap_or(false);
        let mut tracker = AltMenuTracker {
            alt_down: ALT_DOWN.load(Ordering::SeqCst),
            chord: ALT_CHORD.load(Ordering::SeqCst),
        };
        let action = if key_up {
            tracker.on_key_up(vk)
        } else {
            tracker.on_key_down(vk, menu_visible)
        };
        ALT_DOWN.store(tracker.alt_down, Ordering::SeqCst);
        ALT_CHORD.store(tracker.chord, Ordering::SeqCst);
        if action != AltMenuAction::None {
            dispatch_action(action);
        }
    }
    unsafe {
        CallNextHookEx(
            HOOK.lock()
                .map(|hook| *hook as HHOOK)
                .unwrap_or(std::ptr::null_mut()),
            code,
            wparam,
            lparam,
        )
    }
}

pub fn shutdown() {
    if let Ok(mut hook) = HOOK.lock()
        && *hook != 0
    {
        unsafe {
            UnhookWindowsHookEx(*hook as HHOOK);
        }
        *hook = 0;
    }
}

fn post_menu_key<R: Runtime>(window: &WebviewWindow<R>, key: usize) {
    if let Ok(hwnd) = window.hwnd() {
        unsafe {
            PostMessageW(hwnd.0 as HWND, WM_SYSCOMMAND, SC_KEYMENU, key as LPARAM);
        }
    }
}

#[tauri::command]
pub fn hide_windows_menu(app: AppHandle) {
    hide_focused_menu(&app);
}

#[tauri::command]
pub fn toggle_windows_menu(app: AppHandle) {
    toggle_focused_menu(&app);
}

#[tauri::command]
pub fn open_windows_menu(app: AppHandle, letter: String) {
    if let Some(letter) = letter.chars().next() {
        open_focused_menu(&app, letter.to_ascii_uppercase());
    }
}

#[tauri::command]
pub fn windows_menu_visible(app: AppHandle) -> bool {
    focused_window(&app)
        .and_then(|window| window.is_menu_visible().ok())
        .unwrap_or(false)
}

#[cfg(test)]
mod tests {
    use super::{AltMenuAction, AltMenuTracker};
    use windows_sys::Win32::UI::Input::KeyboardAndMouse::{VK_ESCAPE, VK_MENU};

    #[test]
    fn alt_alone_toggles_the_menu_bar() {
        let mut tracker = AltMenuTracker::default();
        assert_eq!(tracker.on_key_down(VK_MENU, false), AltMenuAction::None);
        assert_eq!(tracker.on_key_up(VK_MENU), AltMenuAction::ToggleBar);
    }

    #[test]
    fn alt_f_opens_the_file_menu() {
        let mut tracker = AltMenuTracker::default();
        assert_eq!(tracker.on_key_down(VK_MENU, false), AltMenuAction::None);
        assert_eq!(tracker.on_key_down(0x46, false), AltMenuAction::OpenMenu('F'));
        assert_eq!(tracker.on_key_up(VK_MENU), AltMenuAction::None);
    }

    #[test]
    fn alt_digit_does_not_toggle_the_menu_bar() {
        let mut tracker = AltMenuTracker::default();
        assert_eq!(tracker.on_key_down(VK_MENU, false), AltMenuAction::None);
        assert_eq!(tracker.on_key_down(0x31, false), AltMenuAction::None);
        assert_eq!(tracker.on_key_up(VK_MENU), AltMenuAction::None);
    }

    #[test]
    fn escape_hides_a_visible_menu_bar() {
        let mut tracker = AltMenuTracker::default();
        assert_eq!(
            tracker.on_key_down(VK_ESCAPE, true),
            AltMenuAction::HideBar
        );
        assert_eq!(
            tracker.on_key_down(VK_ESCAPE, false),
            AltMenuAction::None
        );
    }
}
