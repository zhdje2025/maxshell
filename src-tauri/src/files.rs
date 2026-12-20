use anyhow::{Context, Result, ensure};
use russh_sftp::{
    client::SftpSession,
    protocol::{FileAttributes, OpenFlags},
};
use serde::Serialize;
use std::{
    path::{Path, PathBuf},
    process::Stdio,
    time::{Duration, Instant, UNIX_EPOCH},
};
use tokio::{
    fs,
    io::{AsyncRead, AsyncReadExt, AsyncWrite, AsyncWriteExt},
    process::{Child, Command},
};

#[derive(Serialize, Debug)]
pub struct Entry {
    pub name: String,
    pub dir: bool,
    pub file: bool,
    pub size: u64,
    pub modified: Option<u64>,
}

#[derive(Serialize, Debug)]
pub struct Listing {
    pub path: String,
    pub entries: Vec<Entry>,
}

fn valid_name(name: &str) -> bool {
    !matches!(name, "" | "." | "..") && !name.contains(['/', '\0'])
}

fn joined(dir: &str, name: &str) -> Result<String> {
    ensure!(valid_name(name) && dir.starts_with('/'), "文件路径无效");
    Ok(format!("{}/{}", dir.trim_end_matches('/'), name))
}

// Each request opens a subsystem on the selected master, never a separate login.
// ProxyCommand=false fails closed if the master disappears during startup.
struct Remote {
    sftp: SftpSession,
    _child: Child,
}

impl Remote {
    async fn open(socket: &Path) -> Result<Self> {
        let mut child = Command::new("/usr/bin/ssh")
            .args(["-F", "none", "-S"])
            .arg(socket)
            .args([
                "-o",
                "ProxyCommand=false",
                "-o",
                "BatchMode=yes",
                "-s",
                "mux",
                "sftp",
            ])
            .kill_on_drop(true)
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .stderr(Stdio::null())
            .spawn()?;
        let stream = tokio::io::join(child.stdout.take().unwrap(), child.stdin.take().unwrap());
        let sftp = tokio::time::timeout(Duration::from_secs(15), SftpSession::new(stream))
            .await
            .context("SFTP 连接超时")?
            .context("无法打开 SFTP，请确认服务器支持 SFTP 且 SSH 连接仍有效")?;
        sftp.set_timeout(30);
        Ok(Self {
            sftp,
            _child: child,
        })
    }
}

pub async fn list(socket: Option<PathBuf>, path: &str) -> Result<Listing> {
    let mut entries = vec![];
    let path = if let Some(socket) = socket {
        let remote = Remote::open(&socket).await?;
        let dir = remote
            .sftp
            .canonicalize(if path.is_empty() { "." } else { path })
            .await?;
        ensure!(dir.starts_with('/'), "服务器返回的目录无效");
        for entry in remote.sftp.read_dir(dir.clone()).await? {
            let name = entry.file_name();
            if !valid_name(&name) {
                continue;
            }
            let meta = entry.metadata();
            entries.push(Entry {
                name,
                dir: meta.is_dir(),
                file: meta.is_regular(),
                size: meta.len(),
                modified: meta.mtime.map(u64::from),
            });
        }
        dir
    } else {
        let target = if path.is_empty() {
            std::env::home_dir().context("找不到主目录")?
        } else {
            PathBuf::from(path)
        };
        let dir = fs::canonicalize(target).await?;
        let mut items = fs::read_dir(&dir).await?;
        while let Some(item) = items.next_entry().await? {
            let Ok(name) = item.file_name().into_string() else {
                continue;
            };
            let Ok(meta) = item.metadata().await else {
                continue;
            };
            entries.push(Entry {
                name,
                dir: meta.is_dir(),
                file: meta.is_file(),
                size: meta.len(),
                modified: meta
                    .modified()
                    .ok()
                    .and_then(|t| t.duration_since(UNIX_EPOCH).ok())
                    .map(|t| t.as_secs()),
            });
        }
        dir.to_str().context("仅支持 UTF-8 路径")?.to_owned()
    };
    entries.sort_by_cached_key(|e| (!e.dir, e.name.to_lowercase()));
    Ok(Listing { path, entries })
}

pub async fn mkdir(socket: Option<PathBuf>, path: &str, name: &str) -> Result<()> {
    let target = joined(path, name)?;
    if let Some(socket) = socket {
        let remote = Remote::open(&socket).await?;
        remote.sftp.create_dir(target).await?;
    } else {
        fs::create_dir(target).await?;
    }
    Ok(())
}

async fn stream(
    mut src: impl AsyncRead + Unpin,
    mut dest: impl AsyncWrite + Unpin,
    total: u64,
    progress: impl Fn(u64, u64),
) -> Result<()> {
    let mut buffer = vec![0; 64 * 1024];
    let mut sent = 0;
    let mut last = Instant::now();
    progress(0, total);
    loop {
        let n = src.read(&mut buffer).await?;
        if n == 0 {
            break;
        }
        sent += n as u64;
        ensure!(sent <= total, "传输期间源文件大小发生变化");
        dest.write_all(&buffer[..n]).await?;
        if last.elapsed() >= Duration::from_millis(100) {
            progress(sent, total);
            last = Instant::now();
        }
    }
    dest.shutdown().await?;
    ensure!(sent == total, "传输不完整，源文件大小发生变化");
    progress(sent, total);
    Ok(())
}

pub async fn transfer(
    socket: PathBuf,
    upload: bool,
    local: &str,
    remote: &str,
    name: &str,
    progress: impl Fn(u64, u64),
) -> Result<()> {
    let local_path = joined(local, name)?;
    let remote_path = joined(remote, name)?;
    let client = Remote::open(&socket).await?;
    let sftp = &client.sftp;
    if upload {
        let meta = fs::symlink_metadata(&local_path).await?;
        ensure!(meta.is_file(), "请选择普通文件");
        let input = fs::File::open(&local_path).await?;
        ensure!(
            !sftp.try_exists(remote_path.clone()).await?,
            "远程已有同名文件，请更换目录"
        );
        let tmp = joined(remote, &format!(".maxshell-{}.part", uuid::Uuid::new_v4()))?;
        let mut attrs = FileAttributes::empty();
        attrs.permissions = Some(0o600);
        let output = sftp
            .open_with_flags_and_attributes(
                tmp.clone(),
                OpenFlags::CREATE | OpenFlags::EXCLUDE | OpenFlags::WRITE,
                attrs,
            )
            .await?;
        let result: Result<()> = async {
            stream(input, output, meta.len(), progress).await?;
            sftp.rename(tmp.clone(), remote_path).await?;
            Ok(())
        }
        .await;
        if result.is_err() {
            let _ = sftp.remove_file(tmp).await;
        }
        result
    } else {
        ensure!(
            !fs::try_exists(&local_path).await?,
            "本地已有同名文件，请更换目录"
        );
        let meta = sftp.symlink_metadata(remote_path.clone()).await?;
        ensure!(meta.is_regular(), "请选择普通文件");
        let input = sftp.open(remote_path).await?;
        let (file, temp_path) = tempfile::NamedTempFile::new_in(local)?.into_parts();
        let mut output = fs::File::from_std(file);
        stream(input, &mut output, meta.len(), progress).await?;
        output.sync_all().await?;
        drop(output);
        temp_path.persist_noclobber(local_path)?;
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[tokio::test]
    async fn file_names_are_single_components() {
        let tmp = tempfile::tempdir().unwrap();
        let path = tmp.path().to_str().unwrap();
        for name in ["", ".", "..", "../a", "a/b", "b\0c", "/etc/passwd"] {
            assert!(mkdir(None, path, name).await.is_err());
        }
        mkdir(None, path, "新目录").await.unwrap();
        fs::write(tmp.path().join("a.txt"), b"test").await.unwrap();
        let items = list(None, path).await.unwrap().entries;
        assert_eq!(items[0].name, "新目录");
        assert!(items[0].dir);
        assert_eq!(items[1].size, 4);
    }
}
