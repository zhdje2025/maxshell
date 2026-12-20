pub mod files;
pub mod terminal;

use anyhow::{Result, ensure};
use serde::{Deserialize, Serialize};
use std::{fs, path::Path};

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Profile {
    pub id: String,
    pub name: String,
    pub group: String,
    pub host: String,
    pub user: String,
    pub port: u16,
    pub identity: String,
}

impl Profile {
    pub fn validate(&self) -> Result<()> {
        ensure!(
            !self.id.is_empty() && !self.name.trim().is_empty(),
            "请填写会话名称"
        );
        ensure!(
            !self.host.is_empty()
                && !self.host.starts_with('-')
                && self
                    .host
                    .chars()
                    .all(|c| c.is_ascii_alphanumeric() || ".-_:".contains(c)),
            "请输入有效的主机名或 IP 地址"
        );
        ensure!(
            !self.user.is_empty()
                && !self.user.starts_with('-')
                && self
                    .user
                    .chars()
                    .all(|c| c.is_ascii_alphanumeric() || "._-".contains(c)),
            "请输入有效的 SSH 用户名"
        );
        ensure!(self.port > 0, "端口必须在 1 到 65535 之间");
        if !self.identity.is_empty() {
            ensure!(
                Path::new(&self.identity).is_absolute()
                    && !self.identity.chars().any(|c| c.is_control() || c == '%'),
                "请选择绝对路径的私钥文件"
            );
        }
        Ok(())
    }
}

pub fn load_profiles(path: &Path) -> Result<Vec<Profile>> {
    let data = match fs::read(path) {
        Ok(data) => data,
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => return Ok(vec![]),
        Err(e) => return Err(e.into()),
    };
    let profiles: Vec<Profile> = serde_json::from_slice(&data)?;
    for profile in &profiles {
        profile.validate()?;
    }
    Ok(profiles)
}

pub fn save_profiles(path: &Path, profiles: &[Profile]) -> Result<()> {
    for profile in profiles {
        profile.validate()?;
    }
    let parent = path.parent().unwrap();
    fs::create_dir_all(parent)?;
    let mut file = tempfile::NamedTempFile::new_in(parent)?;
    serde_json::to_writer_pretty(&mut file, profiles)?;
    file.as_file().sync_all()?;
    file.persist(path)?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn profiles_are_validated_before_replacing_config() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("sessions.json");
        assert!(load_profiles(&path).unwrap().is_empty());
        let mut p = Profile {
            id: "1".into(),
            name: "测试".into(),
            group: "".into(),
            host: "::1".into(),
            user: "me".into(),
            port: 22,
            identity: "".into(),
        };
        save_profiles(&path, &[p.clone()]).unwrap();
        for invalid in [
            "-oProxyCommand=echo",
            "a b",
            "name@host",
            "a\n",
            "a;foo",
            "",
        ] {
            p.host = invalid.into();
            assert!(save_profiles(&path, &[p.clone()]).is_err());
        }
        assert_eq!(load_profiles(&path).unwrap()[0].host, "::1");
        let data = fs::read_to_string(path).unwrap();
        assert!(!data.contains("password"));
    }
}
