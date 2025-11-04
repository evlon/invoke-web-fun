// Native Messaging 读写协议：前置4字节长度（little-endian）+ JSON utf8
// 提供：初始化连接、发送消息、接收消息回调、连接状态

import { log } from './config.js';
import { WebSocketServer } from 'ws';

let connected = false; // Native Messaging
let wsConnected = false; // WebSocket transport
let wsServer = null;
let wsClients = new Set();
let onMessageHandler = null;

// 从 stdin 读取长度帧
function readStdinLoop() {
  const stdin = process.stdin;
  stdin.on('readable', function () {
    try {
      let chunk = stdin.read(4);
      if (!chunk) return;
      const len = chunk.readUInt32LE(0);
      const jsonBuf = stdin.read(len);
      if (!jsonBuf) return;
      const msgStr = jsonBuf.toString('utf8');
      const msg = JSON.parse(msgStr);
      // 在 -vv（debug）下记录扩展→宿主的交互消息
      log.debug('Extension->Native:', msg);
      if (onMessageHandler) onMessageHandler(msg);
    } catch (e) {
      log.error('NativeMessaging read error:', e);
    }
  });
}

// 发送到 stdout
export function sendNativeMessage(msg) {
  try {
    // 优先通过 WebSocket 发送（替代 Native Messaging）
    if (wsConnected && wsClients.size > 0) {
      const str = JSON.stringify(msg);
      for (const s of wsClients) {
        try { s.send(str); } catch (e) { log.error('WS send error:', e); }
      }
      log.debug('Native->Extension:', msg);
      return;
    }

    const str = JSON.stringify(msg);
    const buf = Buffer.from(str, 'utf8');
    const header = Buffer.alloc(4);
    header.writeUInt32LE(buf.length, 0);
    process.stdout.write(header);
    process.stdout.write(buf);
  } catch (e) {
    log.error('NativeMessaging write error:', e);
  }
}

export function initNativeMessaging() {
  connected = true;
  readStdinLoop();
  log.info('NativeMessaging initialized (stdin/stdout)');
}

export function onNativeMessage(handler) {
  onMessageHandler = handler;
}

export function isNativeConnected() {
  return connected || wsConnected;
}

// 初始化 WebSocket 服务：扩展作为客户端连接到本地宿主
export function initWebSocket(server) {
  try {
    wsServer = new WebSocketServer({ server });
    wsServer.on('connection', (socket) => {
      wsClients.add(socket);
      wsConnected = true;
      log.info('WebSocket client connected');
      socket.on('message', (data) => {
        try {
          const msgStr = data.toString();
          const msg = JSON.parse(msgStr);
          log.debug('Extension->Native:', msg);
          if (onMessageHandler) onMessageHandler(msg);
        } catch (e) {
          log.error('WS message parse error:', e);
        }
      });
      const onClose = () => {
        wsClients.delete(socket);
        wsConnected = wsClients.size > 0;
        log.warn('WebSocket client disconnected');
      };
      socket.on('close', onClose);
      socket.on('error', (e) => log.error('WebSocket client error:', e));
    });
    wsServer.on('error', (e) => log.error('WebSocket server error:', e));
    log.info('WebSocket server initialized');
  } catch (e) {
    log.error('initWebSocket error:', e);
  }
}