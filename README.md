# Invoke Web Fun

基于 Chrome 扩展的 Web 页面能力增强框架（修正版架构实现草案）。

本项目包含三个主要组件：
- `Native App`（服务端）：对外提供 HTTP/RPC API，管理与 Chrome 扩展的连接，并将请求路由到符合要求的网页执行。
- `Chrome Extension`（桥接层）：与 Native App 建立 Native Messaging 连接，定位目标标签页，向内容脚本派发操作并返回结果。
- `Content Script + Page Bridge`（网页脚本与页面上下文桥）：在网页上下文中执行 `fetch`、页面函数、异步操作与 `EventSource`，并将结果返回至扩展。

## 目录结构

```
invoke-web-fun/
  ├─ native-app/           # Native App 服务端（同时也是 Native Messaging Host）
  │  ├─ src/
  │  │  ├─ index.js        # 入口：初始化 HTTP API 与 Native Messaging
  │  │  ├─ config.js       # 配置：白名单、认证、超时等
  │  │  ├─ messaging.js    # Native Messaging 长度帧协议读写
  │  │  ├─ api.js          # HTTP API 定义与参数校验
  │  │  └─ sse.js          # SSE 管理与会话事件推送
  │  └─ native-host-manifests/
  │     └─ com.invoke.web.fun.json  # macOS 注册示例（需手动安装）
  └─ extension/            # Chrome 扩展（Manifest v3）
     ├─ manifest.json
     ├─ background.js      # 背景 Service Worker：原生连接、路由与标签选择
     ├─ contentScript.js   # 内容脚本：注入页面桥、消息转发
     └─ pageBridge.js      # 页面上下文桥：实际在页面中执行各类操作
```

## 快速开始

1) 安装 Native App 依赖并启动服务端（开发模式，使用 pnpm）：

```
cd native-app
pnpm install
pnpm start
```

2) 注册 Native Messaging Host（macOS）：

- 将 `native-app/native-host-manifests/com.invoke.web.fun.json` 复制到：
  `~/Library/Application Support/Google/Chrome/NativeMessagingHosts/com.invoke.web.fun.json`
- 打开 `chrome://extensions`，加载本项目的 `extension/`，记下扩展 ID（如 `abcdefghijklmno`）。
- 编辑该 JSON：
  - 将 `allowed_origins` 替换为你的扩展 ID：`"chrome-extension://<EXTENSION_ID>/"`
  - 推荐配置（使用 `/usr/bin/env` 调起 Node）：
    ```json
    {
      "name": "com.invoke.web.fun",
      "description": "Invoke Web Fun Native Messaging Host",
      "path": "/usr/bin/env",
      "type": "stdio",
      "allowed_origins": ["chrome-extension://<EXTENSION_ID>/"],
      "args": [
        "node",
        "/absolute/path/to/your/workspace/invoke-web-fun/native-app/src/index.js"
      ]
    }
    ```
  - 备选配置（直接指定 Node 的绝对路径）：
    ```json
    {
      "name": "com.invoke.web.fun",
      "description": "Invoke Web Fun Native Messaging Host",
      "path": "/usr/local/bin/node",
      "type": "stdio",
      "allowed_origins": ["chrome-extension://<EXTENSION_ID>/"],
      "args": [
        "/absolute/path/to/your/workspace/invoke-web-fun/native-app/src/index.js"
      ]
    }
    ```
  - 注意：此文件必须是严格 JSON 格式，不能包含注释。

- 日志与调试：默认不输出日志以避免干扰 Native Messaging（只在 stderr 输出错误）。如需调试：
  - 通过 CLI 开启：在清单 `args` 追加 `-v`（info）或 `-vv`（debug）
  - 或设置环境变量：`INVOKE_WEB_FUN_LOG_LEVEL=info|debug`
  - 所有日志写入 `stderr`，不会污染 Native Messaging 的 `stdout` 协议帧。

### 文件日志（可选）

- 可将日志同时写入文件，便于排查：
  - 在清单 `args` 追加：`--log-file=/Users/<you>/Library/Logs/invoke-web-fun/native-app.log`
  - 或设置环境变量：`INVOKE_WEB_FUN_LOG_FILE=/Users/<you>/Library/Logs/invoke-web-fun/native-app.log`
- 默认日志级别为 `silent`，仅 `error` 会写入文件；使用 `-v/-vv` 或 `INVOKE_WEB_FUN_LOG_LEVEL` 可提升到 `info/debug`。
- 文件路径支持 `~`，如：`--log-file=~/Library/Logs/invoke-web-fun/native-app.log`。

#### 文件专用日志模式
- 当指定 `--log-file=...` 且启用 `-v` 或 `-vv` 时，日志仅写入文件，不输出到 `stderr`；避免在原生消息宿主进程中产生任何控制台噪音。
- `-v`：记录普通运行信息到文件。
- `-vv`：记录与扩展的交互消息（Extension→Native 与 Native→Extension 的 JSON），用于问题定位。

## WebSocket 模式（推荐，替代 Native Messaging）

- 扩展与本地应用通过 WebSocket 全双工通信，无需 `nativeMessaging` 权限与宿主清单。
- 已提供扩展 Options 页面用于配置 WS 地址与查看连接日志。

使用步骤：
- 启动本地服务：
  - `pnpm --dir native-app start`（或进入 `native-app` 目录后 `pnpm start`）
  - 默认监听 `http://localhost:61171/`，WS 地址为 `ws://localhost:61171/`
  - 如需日志：`pnpm start -- -vv --log-file=/Volumes/data/repos/invoke-web-fun/log/native-app.log`
- 加载扩展：
  - 打开 `chrome://extensions`，加载 `extension/` 目录（MV3）
  - 打开扩展“选项”页面（Options），在“WebSocket 地址”中填入：`ws://localhost:61171/` 并保存
  - 选项页会显示“已连接/未连接”状态并滚动显示日志
- 运行/验证：
  - 访问 `http://localhost:61171/` 内置的 API Caller 页面，测试：
    - Fetch（支持自定义 Headers/Body，且可选择是否“流式响应”）
    - Function / Async / EventSource
  - 后端会通过 WS 将任务下发到扩展，扩展定位目标页并在页面上下文执行，再通过 WS 回传结果

注意：
- 如需修改端口，请在 `native-app/src/config.js` 中调整 `SERVER_PORT`，并在扩展 Options 中同步更新 WS 地址。
- WebSocket 模式不再要求安装或配置原生宿主清单（`com.invoke.web.fun.json`）。如无需兼容旧方案，可忽略该步骤。

- 权限与路径：确保上述路径存在且可执行；建议 `chmod 644` 文件权限。

3) 验证连接：

- 在 `chrome://extensions` 中打开扩展的 Service Worker 控制台，观察日志：
  - 成功连接时：`[InvokeWebFun] Native connected`
  - 断开时：`Native disconnected`
- 打开 `http://localhost:61171/`（API Caller），按下方步骤测试四个场景。

3) 加载扩展：

- 打开 Chrome → 扩展程序 → 开发者模式 → 加载已解压的扩展，选择 `extension/` 目录。

4) 测试 API（示例）：

```
curl -X POST http://localhost:61171/api/execute/fetch \
  -H 'Content-Type: application/json' \
  -H 'x-api-key: change-me' \
  -d '{
        "targetUrl": "https://example.com/*",
        "fetchOptions": {
          "url": "https://example.com/api/products",
          "method": "GET",
          "headers": {"X-Custom-Header": "value"}
        },
        "timeout": 30000
      }'
```

流式 Fetch（SSE 转发）示例：

```
curl -X POST http://localhost:61171/api/execute/fetch-stream \
  -H 'Content-Type: application/json' \
  -H 'x-api-key: change-me' \
  -d '{
        "targetUrl": "https://chat.deepseek.com/*",
        "fetchOptions": {
          "url": "https://chat.deepseek.com/api/v0/chat/completion",
          "method": "POST",
          "headers": {
            "accept": "*/*",
            "content-type": "application/json",
            "authorization": "Bearer <YOUR_TOKEN>"
          },
          "body": "{\\"prompt\\":\\"hello\\"}"
        },
        "timeout": 30000
      }'

# 然后在浏览器订阅：
# http://localhost:61171/api/async/events/<sessionId>
# 其中 <sessionId> 来自上述接口返回 JSON
```

> 注意：Native App 与扩展需先建立连接（扩展加载后会主动连接）。若尚未连接，将返回错误提示。

## 目标白名单

默认白名单在 `native-app/src/config.js` 的 `allowedTargets` 中配置。请添加/调整为你的域名。例如用于演示：

```
allowedTargets = [
  'https://httpbin.org/*',          // Fetch 演示用
  'http://localhost:61171/*',       // Demo Target 与 API Caller 本地页面
  'https://example.com/*',
  'https://admin.example.com/*',
  'https://data.example.com/import',
  'https://monitor.example.com/dashboard',
  'https://chat.deepseek.com/*'     // DeepSeek 示例（流式 Fetch）
]
```

## 常见问题排查

- `extension_not_connected`：扩展尚未连接 Native Host。请确认清单安装路径与扩展 ID 正确，并在扩展控制台查看连接日志。
- `target_not_allowed`：`targetUrl` 未在白名单中。编辑 `native-app/src/config.js` 的 `allowedTargets`。
- `no_matching_tab`：没有打开匹配的目标标签页。请先在 Chrome 打开匹配的页面，例如 `https://httpbin.org/anything` 或 `http://localhost:61171/demo-target.html`。
- `timeout`：页面操作超时。可在 API 入参调整 `timeout`；或检查目标页函数执行逻辑。

## API 概要

- `POST /api/execute/fetch`：在指定网页上下文执行 `fetch`。
- `POST /api/execute/fetch-stream`：在指定网页上下文执行 `fetch` 并以 SSE 方式流式返回；返回 `{ success, sessionId }`，前端通过 `GET /api/async/events/:sessionId` 订阅 `progress/complete`。
- `POST /api/execute/function`：调用页面函数（支持异步 `Promise`）。
- `POST /api/execute/async`：在页面中启动长任务，返回 `sessionId`，通过 `SSE` 获取进度与结果。
- `POST /api/execute/eventsource`：在页面中建立 `EventSource`，返回 `sessionId`，通过 `SSE` 转发事件。
- `GET  /api/async/events/:sessionId`：订阅异步任务的进度与完成事件（SSE）。
- `GET  /api/eventsource/events/:sessionId`：订阅页面建立的 `EventSource` 数据事件（SSE）。

### API Caller 使用要点

- 场景一（Fetch）增加了：
  - “请求 Body（原始文本）”输入框，适合 JSON 文本（不会自动序列化）。
  - “流式响应”开关：开启后，后端会返回 `sessionId`，页面自动发起 SSE 订阅并在输出窗口持续追加 `progress`。
- 在进行跨站接口调用时，目标标签页需已打开并匹配到 `targetUrl`；请求在页面上下文执行，默认 `credentials: include`。
- 若服务端返回 `text/event-stream`，会按 `data:` 消息块解析；非 SSE 文本会按分块回传。
- DeepSeek 示例需要填写你的真实 `authorization` Token，可能还需附加平台特定头（如 PoW 校验），可直接在“自定义请求头”里补充。

## 安全与配置

- 认证：通过 `x-api-key` 头校验（见 `native-app/src/config.js`）。
- 白名单：限制目标网页匹配列表（`allowedTargets`）。
- 超时：各操作超时控制（`DEFAULT_TIMEOUT_MS`）。
- 风险控制与日志：保留扩展，便于后续增强审计与限流。

## 重要说明

- 此实现为架构骨架，满足数据流与组件职责，细节如页面函数名称与具体业务逻辑需由目标网页提供。
- Native Messaging 在 MV3 Service Worker 下的连接保活策略需结合 `alarms` 或事件驱动维护；本实现提供连接管理钩子，后续可根据业务加固。