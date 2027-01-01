//! Local IPC used by `mdner --wait`. Unix builds keep the existing domain
//! socket; Windows uses a named pipe with the same request/response contract.

use std::{
    io::{Read, Write},
    path::{Path, PathBuf},
};

#[cfg(unix)]
use std::os::unix::net::{UnixListener, UnixStream};

pub const CLI_WAIT_SOCKET_FILE: &str = "dev.chann.markdowner.cli-wait.sock";
#[cfg(windows)]
const CLI_WAIT_PIPE_NAME: &str = r"\\.\pipe\dev.chann.markdowner.cli-wait";

pub fn cli_wait_endpoint() -> PathBuf {
    #[cfg(windows)]
    {
        PathBuf::from(CLI_WAIT_PIPE_NAME)
    }
    #[cfg(not(windows))]
    {
        std::env::temp_dir().join(CLI_WAIT_SOCKET_FILE)
    }
}

pub struct CliWaitStream {
    #[cfg(unix)]
    inner: UnixStream,
    #[cfg(windows)]
    inner: std::fs::File,
}

impl CliWaitStream {
    pub fn try_clone(&self) -> std::io::Result<Self> {
        Ok(Self {
            inner: self.inner.try_clone()?,
        })
    }

    pub fn shutdown_both(&self) -> std::io::Result<()> {
        #[cfg(unix)]
        {
            self.inner.shutdown(std::net::Shutdown::Both)
        }
        #[cfg(windows)]
        {
            let _ = self;
            Ok(())
        }
    }
}

impl Read for CliWaitStream {
    fn read(&mut self, buf: &mut [u8]) -> std::io::Result<usize> {
        self.inner.read(buf)
    }
}

impl Write for CliWaitStream {
    fn write(&mut self, buf: &[u8]) -> std::io::Result<usize> {
        self.inner.write(buf)
    }

    fn flush(&mut self) -> std::io::Result<()> {
        self.inner.flush()
    }
}

pub fn connect_cli_wait(endpoint: &Path) -> Option<CliWaitStream> {
    #[cfg(unix)]
    {
        UnixStream::connect(endpoint)
            .ok()
            .map(|inner| CliWaitStream { inner })
    }
    #[cfg(windows)]
    {
        std::fs::OpenOptions::new()
            .read(true)
            .write(true)
            .open(endpoint)
            .ok()
            .map(|inner| CliWaitStream { inner })
    }
}

pub fn bind_cli_wait_listener(endpoint: &Path) -> std::io::Result<CliWaitListener> {
    #[cfg(unix)]
    {
        let _ = std::fs::remove_file(endpoint);
        UnixListener::bind(endpoint).map(|inner| CliWaitListener { inner })
    }
    #[cfg(windows)]
    {
        let _ = endpoint;
        Ok(CliWaitListener {})
    }
}

pub struct CliWaitListener {
    #[cfg(unix)]
    inner: UnixListener,
}

impl CliWaitListener {
    pub fn accept(&self) -> std::io::Result<CliWaitStream> {
        #[cfg(unix)]
        {
            let (inner, _) = self.inner.accept()?;
            Ok(CliWaitStream { inner })
        }
        #[cfg(windows)]
        {
            accept_named_pipe()
        }
    }
}

#[cfg(windows)]
fn accept_named_pipe() -> std::io::Result<CliWaitStream> {
    use std::os::windows::ffi::OsStrExt;
    use std::os::windows::io::{FromRawHandle, RawHandle};

    use windows_sys::Win32::Foundation::{
        CloseHandle, ERROR_PIPE_CONNECTED, GetLastError, INVALID_HANDLE_VALUE,
    };
    use windows_sys::Win32::Storage::FileSystem::PIPE_ACCESS_DUPLEX;
    use windows_sys::Win32::System::Pipes::{
        ConnectNamedPipe, CreateNamedPipeW, PIPE_READMODE_BYTE, PIPE_TYPE_BYTE,
        PIPE_UNLIMITED_INSTANCES, PIPE_WAIT,
    };

    let wide: Vec<u16> = std::ffi::OsStr::new(CLI_WAIT_PIPE_NAME)
        .encode_wide()
        .chain(std::iter::once(0))
        .collect();

    loop {
        let handle = unsafe {
            CreateNamedPipeW(
                wide.as_ptr(),
                PIPE_ACCESS_DUPLEX,
                PIPE_TYPE_BYTE | PIPE_READMODE_BYTE | PIPE_WAIT,
                PIPE_UNLIMITED_INSTANCES,
                4096,
                4096,
                0,
                std::ptr::null(),
            )
        };
        if handle == INVALID_HANDLE_VALUE {
            return Err(std::io::Error::last_os_error());
        }
        let connected = unsafe { ConnectNamedPipe(handle, std::ptr::null_mut()) };
        if connected != 0 || unsafe { GetLastError() } == ERROR_PIPE_CONNECTED {
            let file = unsafe { std::fs::File::from_raw_handle(handle as RawHandle) };
            return Ok(CliWaitStream { inner: file });
        }
        unsafe {
            CloseHandle(handle);
        }
    }
}
