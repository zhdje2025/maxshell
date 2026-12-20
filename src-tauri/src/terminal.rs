use crate::Profile;
use anyhow::{Context, Result, ensure};
use portable_pty::{Child, CommandBuilder, MasterPty, PtySize, native_pty_system};
use serde::Serialize;
use std::os::unix::fs::PermissionsExt;
use std::{
    collections::HashMap,
    io::{Read, Write},
    path::PathBuf,
    sync::{Arc, Mutex, mpsc},
    thread,
    time::Duration,
};
use tempfile::TempDir;

#[derive(Serialize, Debug)]
#[serde(tag = "type", rename_all = "lowercase")]
pub enum Event {
    Data { bytes: Vec<u8> },
    Ready,
    Exit { code: Option<u32> },
}

type Process = Arc<Mutex<Box<dyn Child + Send + Sync>>>;

struct Session {
    input: mpsc::SyncSender<String>,
    master: Box<dyn MasterPty + Send>,
    process: Process,
    control: Option<TempDir>,
}

impl Drop for Session {
    fn drop(&mut self) {
        let mut child = self.process.lock().unwrap();
        if matches!(child.try_wait(), Ok(None)) {
            let _ = child.kill();
        }
    }
}

#[derive(Default)]
pub struct Sessions(Mutex<HashMap<String, Session>>);

fn size(cols: u16, rows: u16) -> PtySize {
    PtySize {
        cols: cols.max(2),
        rows: rows.max(1),
        ..Default::default()
    }
}

fn command(profile: Option<&Profile>) -> Result<(CommandBuilder, Option<TempDir>)> {
    let (mut cmd, dir) = if let Some(p) = profile {
        p.validate()?;
        // A short private directory also fits macOS's 104-byte sockaddr_un.
        let dir = tempfile::Builder::new()
            .permissions(std::fs::Permissions::from_mode(0o700))
            .prefix("maxshell-")
            .tempdir_in("/tmp")?;
        let mut cmd = CommandBuilder::new("/usr/bin/ssh");
        // Non-root sshd cannot write login records for a remote PTY on Linux.
        let tty = if cfg!(test) { "-T" } else { "-tt" };
        cmd.args([tty, "-e", "none", "-M", "-S"]);
        cmd.arg(dir.path().join("mux"));
        cmd.args([
            "-o",
            "ControlPersist=no",
            "-o",
            "StrictHostKeyChecking=ask",
            "-o",
            "ServerAliveInterval=30",
            "-o",
            "ServerAliveCountMax=3",
            "-o",
            "ConnectTimeout=15",
            "-p",
        ]);
        cmd.arg(p.port.to_string());
        cmd.args(["-l", &p.user]);
        if !p.identity.is_empty() {
            ensure!(
                std::path::Path::new(&p.identity).is_file(),
                "找不到私钥文件"
            );
            cmd.args(["-o", "IdentitiesOnly=yes", "-i", &p.identity]);
        }
        #[cfg(test)]
        cmd.args(["-F", "none", "-o", "UserKnownHostsFile=/dev/null"]);
        cmd.args(["--", &p.host]);
        cmd.env("SSH_ASKPASS_REQUIRE", "never");
        (cmd, Some(dir))
    } else {
        let mut cmd =
            CommandBuilder::new(std::env::var_os("SHELL").unwrap_or_else(|| "/bin/sh".into()));
        cmd.arg("-l");
        (cmd, None)
    };
    cmd.env("TERM", "xterm-256color");
    cmd.env("COLORTERM", "truecolor");
    if let Some(home) = std::env::home_dir() {
        cmd.cwd(home);
    }
    Ok((cmd, dir))
}

impl Sessions {
    pub fn open(
        self: &Arc<Self>,
        id: String,
        profile: Option<&Profile>,
        cols: u16,
        rows: u16,
        send: impl Fn(Event) -> bool + Send + Sync + 'static,
    ) -> Result<()> {
        let (cmd, control) = command(profile)?;
        let mut sessions = self.0.lock().unwrap();
        ensure!(!sessions.contains_key(&id), "会话已启动");
        let pair = native_pty_system().openpty(size(cols, rows))?;
        let mut writer = pair.master.take_writer()?;
        let mut reader = pair.master.try_clone_reader()?;
        let child = pair.slave.spawn_command(cmd)?;
        drop(pair.slave);
        let process = Arc::new(Mutex::new(child));
        let (input, rx) = mpsc::sync_channel::<String>(256);
        let socket = control.as_ref().map(|d| d.path().join("mux"));
        sessions.insert(
            id.clone(),
            Session {
                input,
                master: pair.master,
                process: process.clone(),
                control,
            },
        );
        drop(sessions);

        thread::spawn(move || {
            while let Ok(text) = rx.recv() {
                if writer.write_all(text.as_bytes()).is_err() {
                    break;
                }
            }
        });

        let send = Arc::new(send);
        let output = send.clone();
        let read_thread = thread::spawn(move || {
            let mut buf = [0; 8192];
            while let Ok(n) = reader.read(&mut buf) {
                if n == 0
                    || !output(Event::Data {
                        bytes: buf[..n].to_vec(),
                    })
                {
                    break;
                }
            }
        });

        let registry = Arc::downgrade(self);
        thread::spawn(move || {
            let mut ready = false;
            let code = loop {
                match process.lock().unwrap().try_wait() {
                    Ok(Some(status)) => break Some(status.exit_code()),
                    Err(_) => break None,
                    Ok(None) => {}
                }
                // OpenSSH creates its master socket only after authentication.
                if !ready && socket.as_ref().is_none_or(|s| s.exists()) {
                    send(Event::Ready);
                    ready = true;
                }
                thread::sleep(Duration::from_millis(100));
            };
            if let Some(registry) = registry.upgrade() {
                let mut sessions = registry.0.lock().unwrap();
                if sessions
                    .get(&id)
                    .is_some_and(|s| Arc::ptr_eq(&s.process, &process))
                {
                    sessions.remove(&id);
                }
            }
            let _ = read_thread.join();
            send(Event::Exit { code });
        });
        Ok(())
    }

    pub fn write(&self, id: &str, text: String) -> Result<()> {
        self.0
            .lock()
            .unwrap()
            .get(id)
            .context("终端已关闭")?
            .input
            .try_send(text)
            .map_err(|_| anyhow::anyhow!("终端输入队列不可用，请重试"))
    }

    pub fn resize(&self, id: &str, cols: u16, rows: u16) -> Result<()> {
        self.0
            .lock()
            .unwrap()
            .get(id)
            .context("终端已关闭")?
            .master
            .resize(size(cols, rows))
    }

    pub fn close(&self, id: &str) {
        self.0.lock().unwrap().remove(id);
    }

    pub fn is_empty(&self) -> bool {
        self.0.lock().unwrap().is_empty()
    }

    pub fn close_all(&self) {
        self.0.lock().unwrap().clear();
    }

    pub fn socket(&self, id: &str) -> Result<PathBuf> {
        let sessions = self.0.lock().unwrap();
        let dir = sessions
            .get(id)
            .and_then(|s| s.control.as_ref())
            .context("请选择 SSH 会话")?;
        let path = dir.path().join("mux");
        ensure!(path.exists(), "请先在终端完成 SSH 认证");
        Ok(path)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::files;
    use std::{fs, net::TcpListener, process::Command, time::Instant};

    fn read_until(rx: &mpsc::Receiver<Event>, needle: &str) {
        let deadline = Instant::now() + Duration::from_secs(12);
        let mut out = Vec::new();
        loop {
            match rx.recv_timeout(deadline.saturating_duration_since(Instant::now())) {
                Ok(Event::Data { bytes }) => out.extend(bytes),
                Ok(Event::Ready) if needle.is_empty() => return,
                Ok(Event::Ready) => continue,
                other => panic!(
                    "expected {needle}, got {other:?}: {}",
                    String::from_utf8_lossy(&out)
                ),
            }
            if !needle.is_empty() && String::from_utf8_lossy(&out).contains(needle) {
                return;
            }
        }
    }

    #[test]
    fn local_terminal_io_and_exit() -> Result<()> {
        let sessions = Arc::new(Sessions::default());
        let (tx, rx) = mpsc::channel();
        sessions.open("local".into(), None, 90, 24, move |e| tx.send(e).is_ok())?;
        read_until(&rx, "");
        sessions.resize("local", 106, 35)?;
        sessions.write("local", "stty size\r".into())?;
        read_until(&rx, "35 106");
        sessions.write("local", "printf '%s%s\\n' max shell; exit 7\r".into())?;
        read_until(&rx, "maxshell");
        loop {
            if let Event::Exit { code } = rx.recv_timeout(Duration::from_secs(5))? {
                assert_eq!(code, Some(7));
                break;
            }
        }
        assert!(sessions.write("local", "".into()).is_err());
        Ok(())
    }

    struct Server(std::process::Child);
    impl Drop for Server {
        fn drop(&mut self) {
            let _ = self.0.kill();
            let _ = self.0.wait();
        }
    }

    #[tokio::test(flavor = "multi_thread")]
    #[ignore = "requires a local /usr/sbin/sshd"]
    async fn ssh_sftp_roundtrip() -> Result<()> {
        let tmp = tempfile::Builder::new()
            .permissions(std::fs::Permissions::from_mode(0o700))
            .tempdir()?;
        let root = tmp.path().to_str().unwrap();
        let user = String::from_utf8(Command::new("id").arg("-un").output()?.stdout)?
            .trim()
            .to_string();
        for name in ["host", "identity"] {
            ensure!(
                Command::new("ssh-keygen")
                    .args([
                        "-q",
                        "-t",
                        "ed25519",
                        "-N",
                        "",
                        "-f",
                        &format!("{root}/{name}")
                    ])
                    .status()?
                    .success(),
                "ssh-keygen"
            );
        }
        let port = TcpListener::bind("127.0.0.1:0")?.local_addr()?.port();
        let config = format!("{root}/sshd_config");
        fs::write(
            &config,
            format!(
                "ListenAddress 127.0.0.1
Port {port}
HostKey {root}/host
PidFile {root}/pid
StrictModes no
AuthorizedKeysFile {root}/identity.pub
AllowUsers {user}
AuthenticationMethods publickey
PasswordAuthentication no
KbdInteractiveAuthentication no
DisableForwarding yes
Subsystem sftp internal-sftp
"
            ),
        )?;
        let mut server = Server(
            Command::new("/usr/sbin/sshd")
                .args(["-D", "-e", "-f", &config])
                .spawn()?,
        );
        for _ in 0..50 {
            if tmp.path().join("pid").exists() {
                break;
            }
            ensure!(server.0.try_wait()?.is_none(), "sshd exited");
            thread::sleep(Duration::from_millis(50));
        }
        let p = Profile {
            id: "test".into(),
            name: "test".into(),
            user,
            port,
            group: "".into(),
            host: "127.0.0.1".into(),
            identity: format!("{root}/identity"),
        };
        let sessions = Arc::new(Sessions::default());
        let (tx, rx) = mpsc::channel();
        sessions.open("ssh".into(), Some(&p), 80, 24, move |e| tx.send(e).is_ok())?;
        read_until(&rx, "yes/no");
        ensure!(sessions.socket("ssh").is_err());
        sessions.write("ssh", "yes\r".into())?;
        read_until(&rx, "");
        sessions.resize("ssh", 106, 35)?;
        sessions.write("ssh", "printf '%s%s\\n' ssh ready\n".into())?;
        read_until(&rx, "sshready");
        let socket = sessions.socket("ssh")?;
        files::mkdir(Some(socket.clone()), root, "远程").await?;
        let remote = format!("{root}/远程");
        let download = format!("{root}/download");
        fs::create_dir(&download)?;
        for (name, bytes) in [
            ("空 文件", vec![]),
            ("data ' $; 文件.bin", (0..400000).map(|i| i as u8).collect()),
        ] {
            fs::write(tmp.path().join(name), &bytes)?;
            files::transfer(socket.clone(), true, root, &remote, name, |_, _| {}).await?;
            assert!(
                files::transfer(socket.clone(), true, root, &remote, name, |_, _| {})
                    .await
                    .is_err()
            );
            let listing = files::list(Some(socket.clone()), &remote).await?;
            assert!(
                listing
                    .entries
                    .iter()
                    .any(|e| e.name == name && e.size == bytes.len() as u64)
            );
            files::transfer(socket.clone(), false, &download, &remote, name, |_, _| {}).await?;
            assert_eq!(fs::read(PathBuf::from(&download).join(name))?, bytes);
            assert!(
                files::transfer(socket.clone(), false, &download, &remote, name, |_, _| {})
                    .await
                    .is_err()
            );
        }
        sessions.close("ssh");
        assert!(!socket.exists());
        Ok(())
    }
}
