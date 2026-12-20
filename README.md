# MaxShell

本地运行的 SSH 会话管理器，首版面向 macOS 13 及以上系统。采用 Rust、Tauri 2、React 和 xterm.js。安装包内含界面资源，日常使用无需 Node.js、独立后端、云账号或额外的 SSH 客户端。

## 下载安装

前往 [GitHub Releases](https://github.com/zhdje2025/maxshell/releases/latest) 下载 **MaxShell-macOS-universal.dmg** 和同名的 `.sha256` 文件。在下载目录执行：

```sh
shasum -a 256 -c MaxShell-macOS-universal.dmg.sha256
```

校验通过后打开磁盘映像，将 MaxShell 拖到「应用程序」。应用未使用 Apple Developer ID 分发签名，也未通过公证。若 macOS 阻止启动，请核实文件来源并参考 [Apple 的安全说明](https://support.apple.com/zh-cn/102445)。

Linux 用户可在 Ubuntu 24.04 x86_64 上试用 **MaxShell-linux-amd64.deb**。在下载目录执行 `sha256sum -c MaxShell-linux-amd64.deb.sha256` 校验后，执行 `sudo apt install ./MaxShell-linux-amd64.deb` 安装。

## 在 Mac 上从源码运行

准备 Xcode Command Line Tools（可用 `xcode-select --install` 安装）、[Rust stable](https://rustup.rs/) 和 Node.js 24。确认 `/usr/bin/ssh` 可用。在仓库根目录运行：

```sh
npm ci
npm start
```

`npm start` 同时启动开发服务器和原生窗口，首次编译 Rust 依赖需要一些时间。单独运行 `npm run dev` 只提供界面，浏览器无法调用 PTY 和文件系统。

## 连接与文件传输

1. 在「快速连接」输入 `dev@example.com`、`dev@example.com:2222` 或 `dev@[::1]:2222`。地址中的端口优先。快速连接不会保存为会话。
2. 需要保存时点「新建会话」，填写主机、用户名、端口和可选分组。可选择私钥文件，或使用 OpenSSH 默认密钥、SSH Agent 和服务器允许的交互认证。点击「保存并连接」。
3. 首次连接时，在终端对照管理员提供的主机指纹，确认无误再输入 `yes`。密码和私钥口令在终端提示时输入，不会回显。若主机密钥变化，请先核实原因。
4. 在左侧单击会话打开新标签。悬停后点铅笔可修改或删除保存的配置，现有标签沿用打开时的配置。工具栏支持查找、断开和重新连接。
5. 登录后打开「文件传输」。左侧为本地文件，右侧为当前 SSH 会话的 SFTP 文件。双击目录或输入绝对路径后回车，选中文件，点「上传」或「下载」。支持显示点文件、创建目录和最大化面板。终端的 `cd` 与文件窗口的目录相互独立。

| macOS 快捷键 | 功能 |
| --- | --- |
| ⌘N / ⌘K | 新建会话 / 快速连接 |
| ⌘T / ⌘W | 本地终端 / 关闭当前标签 |
| ⌘E / ⌘F | 文件传输 / 查找终端内容 |
| ⌘B / ⌘, | 切换侧栏 / 字体、光标与回滚设置 |

### 数据和安全边界

- Rust 在本地伪终端中直接启动系统 OpenSSH。主机密钥由 OpenSSH 按 `known_hosts` 校验。SSH 配置会读取本机的 `~/.ssh/config`，请只使用可信配置。连接参数独立传入，不拼接远程 shell 命令操作文件。
- 会话信息写入 `~/Library/Application Support/app.maxshell.desktop/sessions.json`。其中包含地址、用户、分组和私钥路径，请妥善保管。应用不保存密码、私钥内容或终端日志。字体等偏好保存在应用本地 WebView 存储中。
- 每个 SSH 标签使用独立的临时 ControlMaster 套接字。SFTP 子系统复用该连接，服务器需要允许额外的会话通道。仅支持普通文件单次双向传输，不递归传输目录，不跟随列表中的符号链接。上传和下载先写临时文件，成功后以原名保存，不覆盖同名目标。连接意外中断时远端可能残留隐藏的 `.maxshell-*.part` 文件。
- 关闭标签会终止相应进程。退出应用前请先结束重要任务并确认传输完成。需要保留的远程任务可在服务器上使用 tmux 等工具。

## 生成 macOS 应用和 DMG

在 Mac 上为当前 CPU 架构构建：

```sh
npm run bundle:mac
```

生成物位于 `src-tauri/target/release/bundle/macos/` 和 `src-tauri/target/release/bundle/dmg/`。同时支持 Apple Silicon 和 Intel 的通用构建：

```sh
rustup target add aarch64-apple-darwin x86_64-apple-darwin
npm run bundle:mac -- --target universal-apple-darwin
```

通用包位于 `src-tauri/target/universal-apple-darwin/release/bundle/`。也可在 GitHub Actions 手动运行 **MaxShell macOS** 工作流，或推送版本标签 `v*` 触发。工作流会运行测试，构建通用应用，检查架构和磁盘映像，并将 DMG 保存为工作流产物。推送版本标签时还会生成 Linux 安装包，将两个平台的安装包与 SHA-256 校验文件附加到对应的 GitHub Release 草稿，供维护者检查后发布。项目未配置 Apple Developer ID 分发签名或公证，面向他人分发前需要另行配置。

## 开发验证

```sh
npm run check
npm run build
npx playwright install chromium
npm test
cargo clippy --manifest-path src-tauri/Cargo.toml --all-targets -- -D warnings
```

- `npm run check` 执行 TypeScript 检查和 Rust 核心测试。界面测试通过 Playwright 模拟桌面 IPC，使用真实 xterm 渲染。可通过环境变量 `CHROMIUM_PATH` 指定现有 Chromium，或用 `npx playwright install webkit` 和 `npx playwright test --browser=webkit` 验证 WebKit。
- 有 `/usr/sbin/sshd`、`ssh-keygen` 和当前用户可启动的 OpenSSH 服务端时，可额外运行以下集成测试。它监听随机的 IPv4 回环端口，生成临时主机和用户密钥，禁用密码登录和转发，不读取或写入个人 known_hosts。测试覆盖首次指纹提示、远程命令、SFTP 建目录、空文件与二进制上传下载、同名保护和断开清理。非特权 sshd 不能写系统登录记录，因此测试连接使用 `-T`，伪终端与尺寸变化另用本地 shell 测试。应用实际连接使用 `-tt`。

```sh
cargo test --manifest-path src-tauri/Cargo.toml --no-default-features -- --include-ignored
```

Linux 使用相同的 Unix 后端，需安装 OpenSSH、GTK 3、WebKitGTK 4.1 及 [Tauri Linux 构建依赖](https://v2.tauri.app/start/prerequisites/)。当前未适配 Windows 的 SSH 连接复用、路径和本地 shell。
