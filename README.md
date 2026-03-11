# opencode-telegram-bridge

让 iPhone 上的 Telegram 聊天框，直接成为你本机 OpenCode 会话的远程替代入口。

## 当前 MVP 能力

- 列出本机已有 OpenCode 会话
- 切换当前绑定会话
- 新建会话
- 向当前会话发送消息
- 查看最近历史 / todo / diff
- 暂停当前会话、继续当前会话
- 在会话有新 assistant 输出时自动推送到 Telegram
- 普通消息与 `/resume` 都采用**非阻塞投递**，不会因为等待 OpenCode 回答而卡住 Telegram 轮询

## 架构

- Telegram Bot API 长轮询
- 本机 OpenCode HTTP API（默认 `http://127.0.0.1:4096`）
- 本地 JSON 状态文件，记录 Telegram 用户当前附着的 session

## 使用前提

1. 你的 OpenCode 主机正在运行，并暴露本地 HTTP API。
2. 已创建 Telegram Bot，并拿到 Bot Token。
3. 你知道自己的 Telegram user id，并配置到 `TELEGRAM_ALLOWED_USER_IDS`。
4. Node.js 18+。

## 配置

复制 `.env.example` 到 `.env`，至少填这几项：

- `TELEGRAM_BOT_TOKEN`
- `TELEGRAM_ALLOWED_USER_IDS`
- `OPENCODE_DIRECTORY`

如果你的 OpenCode 服务启用了 `OPENCODE_SERVER_PASSWORD`，也把它填进来。

## 启动

```bash
node src/index.mjs
```

## 中文按钮交互

- `/sessions` 会返回中文会话列表，并带“进入”按钮
- 进入会话后会显示：
  - `🗂️ 返回会话列表`
  - `📜 查看历史`
  - `▶️ 继续会话`
- 进入某个会话后，直接发送普通文本即可继续对话

## 开机自启动（Windows 登录后）

这套方案采用：

- Windows **登录后计划任务** 触发 WSL
- WSL **user systemd** 启动并守护两项服务：
  - `opencode-serve.service`
  - `opencode-telegram-bridge.service`

相关文件：

- `scripts/bootstrap-services.sh`
- `deploy/systemd/*.service`
- `deploy/systemd/opencode-telegram-stack.target`
- `windows/register-autostart.ps1`

注册完成后，明早你登录 Windows 后，WSL 会自动拉起 OpenCode HTTP 服务和 Telegram bridge。

注意：当前自启动方案是**针对这台机器的具体路径**写死的：

- WSL 发行版：`Ubuntu`
- Linux 用户：`xenozy`
- Node：`/home/xenozy/.nvm/versions/node/v24.14.0/bin/node`
- OpenCode：`/home/xenozy/.opencode/bin/opencode`

如果你以后改了 WSL 发行版、用户名、Node 版本或 OpenCode 安装路径，需要同步更新：

- `deploy/systemd/*.service`
- `windows/register-autostart.ps1`

## Telegram 命令

- `/help` 查看帮助
- `/sessions` 列出最近会话
- `/use <session-id|index>` 切换当前会话
- `/new [title]` 新建会话并自动切换
- `/current` 查看当前会话
- `/history [n]` 查看最近消息
- `/todo` 查看当前会话 todo
- `/diff` 查看当前会话 diff 摘要
- `/pause` 中止当前会话正在进行的工作
- `/resume` 向当前会话发送 `continue`

直接发送普通文本时，桥接服务会把它转发给当前会话。

## 说明

这个版本故意保持轻量：

- 不依赖第三方 npm 包
- 默认单机、单用户/少量用户场景
- 默认按 Telegram 私聊场景设计
- 不直接操作 OpenCode 数据库，优先走官方 HTTP 接口

另外，这个 MVP 已经做了**单会话单飞锁**：同一个 Telegram 用户对同一个 OpenCode 会话，不能并发发送两条进行中的请求。

当前推送策略是**轮询会话消息并发送所有未读 assistant 输出**，这样比只发最后一条更接近真实聊天框行为。

后续可以继续补：

- Web 管理页
- 更细的审批流
- 多主机切换
