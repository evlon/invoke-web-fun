import { log } from './config.js';

// 简单的 SSE 会话管理
// 每个 sessionId 维护一个订阅列表（多个客户端可订阅）

const sessions = new Map(); // sessionId -> { subscribers: Set(res), lastEventId: number }

export function createSession(sessionId) {
  if (!sessions.has(sessionId)) {
    sessions.set(sessionId, { subscribers: new Set(), lastEventId: 0 });
    log.info('SSE session created:', sessionId);
  }
}

export function closeSession(sessionId, reason = 'completed') {
  const s = sessions.get(sessionId);
  if (!s) return;
  for (const res of s.subscribers) {
    try {
      res.write(`event: closed\n`);
      res.write(`data: ${JSON.stringify({ type: 'closed', sessionId, reason })}\n\n`);
      res.end();
    } catch {}
  }
  sessions.delete(sessionId);
  log.info('SSE session closed:', sessionId, reason);
}

export function subscribe(sessionId, req, res) {
  const s = sessions.get(sessionId) || { subscribers: new Set(), lastEventId: 0 };
  sessions.set(sessionId, s);

  res.setHeader('Content-Type', 'text/event-stream');
  res.setHeader('Cache-Control', 'no-cache');
  res.setHeader('Connection', 'keep-alive');
  res.flushHeaders?.();

  s.subscribers.add(res);
  res.on('close', () => {
    s.subscribers.delete(res);
  });

  // 初始连接事件
  res.write(`event: connected\n`);
  res.write(`data: ${JSON.stringify({ type: 'connected', sessionId })}\n\n`);
}

export function publish(sessionId, event, payload) {
  const s = sessions.get(sessionId);
  if (!s) return;
  s.lastEventId += 1;
  for (const res of s.subscribers) {
    try {
      if (event) res.write(`event: ${event}\n`);
      res.write(`id: ${s.lastEventId}\n`);
      res.write(`data: ${JSON.stringify(payload)}\n\n`);
    } catch {}
  }
}