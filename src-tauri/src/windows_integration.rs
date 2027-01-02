//! Windows equivalents for CLI install, EDITOR/VISUAL, and default-app
//! registration. macOS keeps its existing AppleScript and NSWorkspace paths.

#![cfg(windows)]

use std::{
    env, fs,
    path::{Path, PathBuf},
};

use windows_sys::Win32::Foundation::ERROR_SUCCESS;
use windows_sys::Win32::System::Registry::{
    HKEY_CURRENT_USER, KEY_READ, REG_SZ, RegCloseKey, RegCreateKeyW, RegOpenKeyExW,
    RegQueryValueExW, RegSetValueExW,
};
use windows_sys::Win32::UI::Shell::{AssocQueryStringW, ASSOCF_NONE, ASSOCSTR_EXECUTABLE};

use crate::shell_managed_block::ManagedShellBlock;

pub const CLI_BINARY_SCRIPT_TAG: &str = "markdowner-cli-wrapper";
pub const CLI_BINARY_CMD_TAG: &str = "rem markdowner-cli-wrapper";
pub const CLI_BINARY_LEGACY_CMD_TAG: &str = "# markdowner-cli-wrapper";
const USER_PATH_SEPARATOR: char = ';';

pub fn user_home_dir() -> Result<PathBuf, String> {
    env::var_os("USERPROFILE")
        .or_else(|| env::var_os("HOME"))
        .map(PathBuf::from)
        .filter(|path| !path.as_os_str().is_empty())
        .ok_or_else(|| "Could not determine home directory for CLI launcher install".to_string())
}

pub fn cli_bin_dir() -> Result<PathBuf, String> {
    let local = env::var_os("LOCALAPPDATA")
        .map(PathBuf::from)
        .ok_or_else(|| "Could not determine LOCALAPPDATA for the mdner install".to_string())?;
    Ok(local.join("Markdowner").join("bin"))
}

pub fn cli_binary_install_path() -> Result<PathBuf, String> {
    Ok(cli_bin_dir()?.join("mdner.cmd"))
}

pub fn cli_launcher_executable_path() -> PathBuf {
    env::current_exe().unwrap_or_else(|_| PathBuf::from("markdowner-desktop.exe"))
}

pub fn wrapper_script(target_executable: &Path) -> String {
    format!(
        "@echo off\r\n{tag}\r\n\"{target}\" %*\r\n",
        tag = CLI_BINARY_CMD_TAG,
        target = target_executable.display(),
    )
}

pub fn git_bash_wrapper_script(target_executable: &Path) -> String {
    let unixish = target_executable.to_string_lossy().replace('\\', "/");
    format!(
        "#!/bin/sh\n# {tag}\nexec \"{unixish}\" \"$@\"\n",
        tag = CLI_BINARY_SCRIPT_TAG,
    )
}

pub fn install_cli_binary(target_executable: &Path) -> Result<(PathBuf, bool), String> {
    let install_path = cli_binary_install_path()?;
    let script = wrapper_script(target_executable);
    if fs::read_to_string(&install_path).ok().as_deref() == Some(script.as_str())
        && user_path_contains(&cli_bin_dir()?)
    {
        write_git_bash_wrapper(target_executable)?;
        return Ok((install_path, true));
    }
    if let Some(parent) = install_path.parent() {
        fs::create_dir_all(parent)
            .map_err(|error| format!("Could not create {}: {error}", parent.display()))?;
    }
    fs::write(&install_path, script).map_err(|error| error.to_string())?;
    write_git_bash_wrapper(target_executable)?;
    ensure_user_path_contains(&cli_bin_dir()?)?;
    Ok((install_path, false))
}

fn write_git_bash_wrapper(target_executable: &Path) -> Result<(), String> {
    let path = cli_bin_dir()?.join("mdner");
    fs::write(path, git_bash_wrapper_script(target_executable)).map_err(|error| error.to_string())
}

pub fn uninstall_cli_binary() -> Result<(PathBuf, bool), String> {
    let install_path = cli_binary_install_path()?;
    let bash_path = cli_bin_dir()?.join("mdner");
    let mut removed = false;
    for path in [&install_path, &bash_path] {
        if !path.exists() {
            continue;
        }
        let contents = fs::read_to_string(path).unwrap_or_default();
        if !wrapper_is_ours(&contents) {
            return Err(format!(
                "{} exists but was not installed by Markdowner. Remove it manually.",
                path.display()
            ));
        }
        fs::remove_file(path).map_err(|error| error.to_string())?;
        removed = true;
    }
    Ok((install_path, !removed))
}

pub fn wrapper_is_ours(contents: &str) -> bool {
    contents.contains(CLI_BINARY_SCRIPT_TAG)
        || contents.contains(CLI_BINARY_CMD_TAG)
        || contents.contains(CLI_BINARY_LEGACY_CMD_TAG)
}

pub fn cli_binary_is_ours(install_path: &Path) -> bool {
    fs::read_to_string(install_path)
        .map(|contents| wrapper_is_ours(&contents))
        .unwrap_or(false)
}

pub fn directory_is_in_path(dir: &Path) -> bool {
    if env::var_os("PATH").is_some_and(|raw| path_contains_dir(&raw, dir)) {
        return true;
    }
    user_path_contains(dir)
}

fn path_contains_dir(raw_path: &std::ffi::OsStr, dir: &Path) -> bool {
    env::split_paths(raw_path).any(|candidate| paths_equal(&candidate, dir))
}

fn paths_equal(left: &Path, right: &Path) -> bool {
    left.to_string_lossy()
        .trim_end_matches(['\\', '/'])
        .eq_ignore_ascii_case(right.to_string_lossy().trim_end_matches(['\\', '/']))
}

fn user_path_contains(dir: &Path) -> bool {
    read_user_env("Path")
        .map(|value| {
            value
                .split(USER_PATH_SEPARATOR)
                .any(|entry| paths_equal(Path::new(entry), dir))
        })
        .unwrap_or(false)
}

fn ensure_user_path_contains(dir: &Path) -> Result<(), String> {
    let current = read_user_env("Path").unwrap_or_default();
    if current
        .split(USER_PATH_SEPARATOR)
        .any(|entry| paths_equal(Path::new(entry), dir))
    {
        return Ok(());
    }
    let next = if current.trim().is_empty() {
        dir.display().to_string()
    } else {
        format!("{current};{}", dir.display())
    };
    write_user_env("Path", &next)?;
    broadcast_environment_change();
    Ok(())
}

pub fn powershell_profile_path() -> Result<PathBuf, String> {
    Ok(user_home_dir()?
        .join("Documents")
        .join("WindowsPowerShell")
        .join("Microsoft.PowerShell_profile.ps1"))
}

pub fn git_bash_rc_path() -> Result<PathBuf, String> {
    Ok(user_home_dir()?.join(".bashrc"))
}

pub const CTRL_G_SNIPPET_POWERSHELL: &str =
    "$env:EDITOR = \"mdner --wait\"\n$env:VISUAL = \"mdner --wait\"";
pub const CTRL_G_SNIPPET_BASH: &str = "export EDITOR=\"mdner --wait\"\nexport VISUAL=\"mdner --wait\"";

const CTRL_G_BEGIN: &str = "# >>> markdowner Ctrl+G launcher >>>";
const CTRL_G_END: &str = "# <<< markdowner Ctrl+G launcher <<<";
const CTRL_G_BLOCK: ManagedShellBlock = ManagedShellBlock::new(CTRL_G_BEGIN, CTRL_G_END);

pub fn ctrl_g_status() -> Result<(PathBuf, String, bool), String> {
    let profile = powershell_profile_path()?;
    let installed = marker_present(&profile) || user_editor_is_mdner();
    Ok((
        profile,
        CTRL_G_SNIPPET_POWERSHELL.to_string(),
        installed,
    ))
}

pub fn install_ctrl_g() -> Result<(PathBuf, bool), String> {
    write_user_env("EDITOR", "mdner --wait")?;
    write_user_env("VISUAL", "mdner --wait")?;
    broadcast_environment_change();

    let profile = powershell_profile_path()?;
    let already = marker_present(&profile);
    append_managed_block(&profile, CTRL_G_SNIPPET_POWERSHELL)?;
    if let Ok(bashrc) = git_bash_rc_path() {
        let _ = append_managed_block(&bashrc, CTRL_G_SNIPPET_BASH);
    }
    Ok((profile, already))
}

pub fn uninstall_ctrl_g() -> Result<(PathBuf, bool), String> {
    let _ = delete_user_env("EDITOR");
    let _ = delete_user_env("VISUAL");
    broadcast_environment_change();
    let profile = powershell_profile_path()?;
    let already = !marker_present(&profile);
    remove_managed_block(&profile)?;
    if let Ok(bashrc) = git_bash_rc_path() {
        let _ = remove_managed_block(&bashrc);
    }
    Ok((profile, already))
}

fn user_editor_is_mdner() -> bool {
    read_user_env("EDITOR")
        .map(|value| value.to_ascii_lowercase().contains("mdner"))
        .unwrap_or(false)
}

fn marker_present(path: &Path) -> bool {
    fs::read_to_string(path)
        .map(|contents| CTRL_G_BLOCK.marker_is_present(&contents))
        .unwrap_or(false)
}

fn append_managed_block(path: &Path, snippet: &str) -> Result<(), String> {
    let existing = match fs::read_to_string(path) {
        Ok(contents) => contents,
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => String::new(),
        Err(error) => return Err(error.to_string()),
    };
    if existing.contains(&CTRL_G_BLOCK.render(snippet)) {
        return Ok(());
    }
    if let Some(parent) = path.parent() {
        fs::create_dir_all(parent).map_err(|error| error.to_string())?;
    }
    let next = CTRL_G_BLOCK.append_to(CTRL_G_BLOCK.remove_from(&existing), &CTRL_G_BLOCK.render(snippet));
    fs::write(path, next).map_err(|error| error.to_string())
}

fn remove_managed_block(path: &Path) -> Result<(), String> {
    let existing = match fs::read_to_string(path) {
        Ok(contents) => contents,
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => return Ok(()),
        Err(error) => return Err(error.to_string()),
    };
    if !CTRL_G_BLOCK.marker_is_present(&existing) {
        return Ok(());
    }
    fs::write(path, CTRL_G_BLOCK.remove_from(&existing)).map_err(|error| error.to_string())
}

pub fn default_md_handler_status() -> Result<(bool, Option<String>), String> {
    let handler = query_assoc_executable(".md");
    let current = cli_launcher_executable_path();
    let is_default = handler
        .as_ref()
        .is_some_and(|path| paths_equal(Path::new(path), &current));
    Ok((is_default, handler))
}

pub fn set_default_md_handler() -> Result<(), String> {
    register_markdown_progid()?;
    std::process::Command::new("cmd")
        .args(["/C", "start", "", "ms-settings:defaultapps"])
        .spawn()
        .map_err(|error| format!("Could not open Windows default-app settings: {error}"))?;
    Ok(())
}

fn query_assoc_executable(extension: &str) -> Option<String> {
    let ext: Vec<u16> = extension.encode_utf16().chain(std::iter::once(0)).collect();
    let mut length = 0u32;
    unsafe {
        AssocQueryStringW(
            ASSOCF_NONE,
            ASSOCSTR_EXECUTABLE,
            ext.as_ptr(),
            std::ptr::null(),
            std::ptr::null_mut(),
            &mut length,
        );
    }
    if length == 0 {
        return None;
    }
    let mut buffer = vec![0u16; length as usize];
    let status = unsafe {
        AssocQueryStringW(
            ASSOCF_NONE,
            ASSOCSTR_EXECUTABLE,
            ext.as_ptr(),
            std::ptr::null(),
            buffer.as_mut_ptr(),
            &mut length,
        )
    };
    if status != 0 {
        return None;
    }
    let end = buffer.iter().position(|unit| *unit == 0).unwrap_or(buffer.len());
    Some(String::from_utf16_lossy(&buffer[..end]))
}

fn register_markdown_progid() -> Result<(), String> {
    let exe = cli_launcher_executable_path();
    let command = format!("\"{}\" \"%1\"", exe.display());
    write_hkcu_string(r"Software\Classes\Markdowner.md", "", "Markdown Document")?;
    write_hkcu_string(
        r"Software\Classes\Markdowner.md\shell\open\command",
        "",
        &command,
    )?;
    write_hkcu_string(r"Software\Classes\.md", "", "Markdowner.md")?;
    write_hkcu_string(r"Software\Classes\.markdown", "", "Markdowner.md")?;
    write_hkcu_string(
        r"Software\Markdowner\Capabilities",
        "ApplicationName",
        "Markdowner",
    )?;
    write_hkcu_string(
        r"Software\Markdowner\Capabilities\FileAssociations",
        ".md",
        "Markdowner.md",
    )?;
    write_hkcu_string(
        r"Software\Markdowner\Capabilities\FileAssociations",
        ".markdown",
        "Markdowner.md",
    )?;
    write_hkcu_string(
        r"Software\RegisteredApplications",
        "Markdowner",
        r"Software\Markdowner\Capabilities",
    )?;
    Ok(())
}

fn read_user_env(name: &str) -> Option<String> {
    read_hkcu_string(r"Environment", name)
}

fn write_user_env(name: &str, value: &str) -> Result<(), String> {
    write_hkcu_string(r"Environment", name, value)
}

fn delete_user_env(name: &str) -> Result<(), String> {
    write_hkcu_string(r"Environment", name, "")
}

fn read_hkcu_string(subkey: &str, value_name: &str) -> Option<String> {
    let subkey_wide = wide(subkey);
    let mut key = std::ptr::null_mut();
    let status = unsafe {
        RegOpenKeyExW(
            HKEY_CURRENT_USER,
            subkey_wide.as_ptr(),
            0,
            KEY_READ,
            &mut key,
        )
    };
    if status != ERROR_SUCCESS {
        return None;
    }
    let value_wide = wide(value_name);
    let mut kind = 0u32;
    let mut size = 0u32;
    let query = unsafe {
        RegQueryValueExW(
            key,
            value_wide.as_ptr(),
            std::ptr::null_mut(),
            &mut kind,
            std::ptr::null_mut(),
            &mut size,
        )
    };
    if query != ERROR_SUCCESS || size == 0 {
        unsafe {
            RegCloseKey(key);
        }
        return None;
    }
    let mut buffer = vec![0u8; size as usize];
    let query = unsafe {
        RegQueryValueExW(
            key,
            value_wide.as_ptr(),
            std::ptr::null_mut(),
            &mut kind,
            buffer.as_mut_ptr(),
            &mut size,
        )
    };
    unsafe {
        RegCloseKey(key);
    }
    if query != ERROR_SUCCESS {
        return None;
    }
    let utf16: Vec<u16> = buffer
        .chunks_exact(2)
        .map(|chunk| u16::from_le_bytes([chunk[0], chunk[1]]))
        .take_while(|unit| *unit != 0)
        .collect();
    Some(String::from_utf16_lossy(&utf16))
}

fn write_hkcu_string(subkey: &str, value_name: &str, value: &str) -> Result<(), String> {
    let subkey_wide = wide(subkey);
    let mut key = std::ptr::null_mut();
    let status = unsafe { RegCreateKeyW(HKEY_CURRENT_USER, subkey_wide.as_ptr(), &mut key) };
    if status != ERROR_SUCCESS {
        return Err(format!("Could not open registry key {subkey}"));
    }
    let value_wide = wide(value_name);
    let data: Vec<u16> = value.encode_utf16().chain(std::iter::once(0)).collect();
    let bytes = unsafe {
        std::slice::from_raw_parts(data.as_ptr().cast::<u8>(), data.len() * 2)
    };
    let set = unsafe {
        RegSetValueExW(
            key,
            value_wide.as_ptr(),
            0,
            REG_SZ,
            bytes.as_ptr(),
            bytes.len() as u32,
        )
    };
    unsafe {
        RegCloseKey(key);
    }
    if set != ERROR_SUCCESS {
        return Err(format!("Could not write registry value {value_name}"));
    }
    Ok(())
}

fn wide(value: &str) -> Vec<u16> {
    value.encode_utf16().chain(std::iter::once(0)).collect()
}

fn broadcast_environment_change() {
    use windows_sys::Win32::UI::WindowsAndMessaging::{
        HWND_BROADCAST, SMTO_ABORTIFHUNG, SendMessageTimeoutW, WM_SETTINGCHANGE,
    };
    let environment: Vec<u16> = "Environment".encode_utf16().chain(std::iter::once(0)).collect();
    unsafe {
        SendMessageTimeoutW(
            HWND_BROADCAST,
            WM_SETTINGCHANGE,
            0,
            environment.as_ptr() as isize,
            SMTO_ABORTIFHUNG,
            2000,
            std::ptr::null_mut(),
        );
    }
}

pub fn read_clipboard_text() -> Result<String, String> {
    use windows_sys::Win32::System::DataExchange::{
        CloseClipboard, GetClipboardData, OpenClipboard,
    };
    use windows_sys::Win32::System::Memory::{GlobalLock, GlobalUnlock};
    const CF_UNICODETEXT: u32 = 13;

    unsafe {
        if OpenClipboard(std::ptr::null_mut()) == 0 {
            return Err("Could not open the clipboard".into());
        }
        let handle = GetClipboardData(CF_UNICODETEXT);
        if handle.is_null() {
            CloseClipboard();
            return Ok(String::new());
        }
        let locked = GlobalLock(handle) as *const u16;
        if locked.is_null() {
            CloseClipboard();
            return Err("Could not read the clipboard".into());
        }
        let mut len = 0usize;
        while *locked.add(len) != 0 {
            len += 1;
        }
        let text = String::from_utf16_lossy(std::slice::from_raw_parts(locked, len));
        GlobalUnlock(handle);
        CloseClipboard();
        Ok(text)
    }
}

pub fn find_edge_executable() -> Option<PathBuf> {
    let candidates = [
        env::var_os("PROGRAMFILES(X86)").map(|root| {
            PathBuf::from(root).join(r"Microsoft\Edge\Application\msedge.exe")
        }),
        env::var_os("PROGRAMFILES").map(|root| {
            PathBuf::from(root).join(r"Microsoft\Edge\Application\msedge.exe")
        }),
        env::var_os("LOCALAPPDATA").map(|root| {
            PathBuf::from(root).join(r"Microsoft\Edge\Application\msedge.exe")
        }),
    ];
    candidates.into_iter().flatten().find(|path| path.is_file())
}

#[cfg(test)]
mod tests {
    use super::{
        CLI_BINARY_CMD_TAG, CLI_BINARY_LEGACY_CMD_TAG, git_bash_wrapper_script, wrapper_is_ours,
        wrapper_script,
    };
    use std::path::Path;

    #[test]
    fn cmd_wrapper_uses_a_rem_comment() {
        let script = wrapper_script(Path::new(r"C:\Markdowner\markdowner-desktop.exe"));
        assert!(script.contains(CLI_BINARY_CMD_TAG));
        assert!(!script.contains(CLI_BINARY_LEGACY_CMD_TAG));
        assert!(script.starts_with("@echo off\r\n"));
    }

    #[test]
    fn wrapper_ownership_accepts_legacy_hash_and_new_rem_markers() {
        assert!(wrapper_is_ours("@echo off\r\n# markdowner-cli-wrapper\r\n"));
        assert!(wrapper_is_ours("@echo off\r\nrem markdowner-cli-wrapper\r\n"));
        assert!(!wrapper_is_ours("@echo off\r\necho foreign\r\n"));
    }

    #[test]
    fn git_bash_wrapper_keeps_a_shell_comment() {
        let script = git_bash_wrapper_script(Path::new(r"C:\Markdowner\markdowner-desktop.exe"));
        assert!(script.contains("# markdowner-cli-wrapper"));
    }
}
