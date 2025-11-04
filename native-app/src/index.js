import express from 'express';
import cors from 'cors';
import path from 'path';
import { fileURLToPath } from 'url';
import { SERVER_PORT, log, setLogLevel, setLogFile, setLogSink } from './config.js';
import { initNativeMessaging, initWebSocket, onNativeMessage, sendNativeMessage } from './messaging.js';
import { createApiRouter } from './api.js';

// 解析 CLI 日志参数：-v（info），-vv（debug），否则 silent
const vCount = (process.argv.filter(a => a === '-v').length) + (process.argv.includes('--verbose') ? 1 : 0);
if (vCount >= 2) setLogLevel('debug');
else if (vCount >= 1) setLogLevel('info');
else setLogLevel('silent');

// 文件日志：--log-file=/path/to/log 或 ENV INVOKE_WEB_FUN_LOG_FILE
const logFileArg = process.argv.find(a => a.startsWith('--log-file='));
const logFileEnv = process.env.INVOKE_WEB_FUN_LOG_FILE;
const pickedLogFile = (logFileArg ? logFileArg.split('=')[1] : undefined) || logFileEnv;
if (pickedLogFile) {
  setLogFile(pickedLogFile);
  // 当提供了 --log-file 且启用 -v/-vv（或通过 ENV 设置了 info/debug），仅写入日志文件，不输出到 stderr
  const levelEnv = (process.env.INVOKE_WEB_FUN_LOG_LEVEL || '').toLowerCase();
  const hasVerbose = vCount > 0 || levelEnv === 'info' || levelEnv === 'debug';
  if (hasVerbose) setLogSink('file');
} else {
  // 未提供日志文件时，如果启用了 -v/-vv（或 ENV），避免在控制台输出，改为不输出
  const levelEnv = (process.env.INVOKE_WEB_FUN_LOG_LEVEL || '').toLowerCase();
  const hasVerbose = vCount > 0 || levelEnv === 'info' || levelEnv === 'debug';
  if (hasVerbose) setLogSink('none');
}

// 启动 HTTP 服务
const app = express();
app.use(cors());
app.use('/api', createApiRouter());

// 静态站点：API Caller 与 Demo Target
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const staticRoot = path.resolve(__dirname, '..', '..', 'api-caller');
app.use(express.static(staticRoot));

app.get('/health', (req, res) => {
  res.json({ ok: true });
});

const server = app.listen(SERVER_PORT, () => {
  log.info(`Native App server listening on http://localhost:${SERVER_PORT}`);
});

// 初始化 Native Messaging（作为宿主，接受扩展连接）
initNativeMessaging();
// 初始化 WebSocket 服务（扩展作为客户端连接本地宿主）
initWebSocket(server);

// 扩展 → 宿主 回传消息处理
onNativeMessage((msg) => {
  try {
    const { type } = msg || {};
    // 执行类请求的结果：同步返回
    if (type === 'result') {
      const { requestId } = msg;
      process.emit(`result:${requestId}`, msg);
      return;
    }
    // Echo 测试：原样返回，便于扩展 Options 页面验证连通
    if (type === 'echo') {
      const { requestId, payload } = msg || {};
      sendNativeMessage({ type: 'echo', requestId, payload, ts: Date.now() });
      return;
    }
    // 异步任务进度/完成：发布到 SSE 管道
    if (type === 'progress') {
      const { sessionId, progress, message } = msg;
      process.emit('publish:progress', { sessionId, progress, message });
      return;
    }
    if (type === 'complete') {
      const { sessionId, result } = msg;
      process.emit('publish:complete', { sessionId, result });
      return;
    }
    // EventSource 数据转发
    if (type === 'eventsource') {
      const { sessionId, event, data } = msg;
      process.emit('publish:eventsource', { sessionId, event, data });
      return;
    }
    log.warn('Unknown message from extension:', msg);
  } catch (e) {
    log.error('onNativeMessage error', e);
  }
});