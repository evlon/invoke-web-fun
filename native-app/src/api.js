import express from 'express';
import bodyParser from 'body-parser';
import micromatch from 'micromatch';
import { v4 as uuidv4 } from 'uuid';
import { API_TOKEN, DEFAULT_TIMEOUT_MS, allowedTargets, log } from './config.js';
import { isNativeConnected, sendNativeMessage } from './messaging.js';
import { createSession, subscribe, publish, closeSession } from './sse.js';

// 输入校验与公共逻辑
function ensureAuth(req, res) {
  const token = req.headers['x-api-key'];
  if (!token || token !== API_TOKEN) {
    res.status(401).json({ success: false, error: 'unauthorized' });
    return false;
  }
  return true;
}

function ensureTargetAllowed(targetUrl) {
  return allowedTargets.some((pattern) => micromatch.isMatch(targetUrl, pattern));
}

function ensureNativeReady(res) {
  if (!isNativeConnected()) {
    res.status(503).json({ success: false, error: 'extension_not_connected' });
    return false;
  }
  return true;
}

// 等待一次指定 requestId 的同步返回
function waitForResultOnce(requestId, timeoutMs) {
  return new Promise((resolve, reject) => {
    const timeout = setTimeout(() => reject(new Error('timeout')), timeoutMs || DEFAULT_TIMEOUT_MS);

    // 由 index.js 挂载的全局事件总线接收（通过 process.on/emit 或闭包传入）
    process.once(`result:${requestId}`, (msg) => {
      clearTimeout(timeout);
      resolve(msg);
    });
  });
}

export function createApiRouter() {
  const router = express.Router();
  router.use(bodyParser.json());

  // 1) 在特定网页中执行 HTTP 请求
  router.post('/execute/fetch', async (req, res) => {
    try {
      if (!ensureAuth(req, res)) return;
      const { targetUrl, fetchOptions, timeout } = req.body || {};
      if (!targetUrl || !fetchOptions || !fetchOptions.url) {
        return res.status(400).json({ success: false, error: 'invalid_params' });
      }
      if (!ensureTargetAllowed(targetUrl)) {
        return res.status(403).json({ success: false, error: 'target_not_allowed' });
      }
      if (!ensureNativeReady(res)) return;

      const requestId = uuidv4();
      sendNativeMessage({
        type: 'execute',
        op: 'fetch',
        requestId,
        targetUrl,
        payload: { fetchOptions, timeout }
      });

      const result = await waitForResultOnce(requestId, timeout);
      return res.json(result);
    } catch (e) {
      log.error('fetch error', e);
      return res.status(500).json({ success: false, error: 'internal_error' });
    }
  });

  // 1.1) 在特定网页中执行 HTTP 请求（流式返回，SSE 转发）
  router.post('/execute/fetch-stream', async (req, res) => {
    try {
      if (!ensureAuth(req, res)) return;
      const { targetUrl, fetchOptions, timeout } = req.body || {};
      if (!targetUrl || !fetchOptions || !fetchOptions.url) {
        return res.status(400).json({ success: false, error: 'invalid_params' });
      }
      if (!ensureTargetAllowed(targetUrl)) {
        return res.status(403).json({ success: false, error: 'target_not_allowed' });
      }
      if (!ensureNativeReady(res)) return;

      const sessionId = uuidv4();
      createSession(sessionId);
      // 使用 requestId = sessionId，便于前端通过 /api/async/events/:sessionId 订阅进度
      sendNativeMessage({
        type: 'execute',
        op: 'fetch',
        requestId: sessionId,
        targetUrl,
        payload: { fetchOptions, timeout, stream: true }
      });
      return res.json({ success: true, sessionId });
    } catch (e) {
      log.error('fetch-stream error', e);
      return res.status(500).json({ success: false, error: 'internal_error' });
    }
  });

  // 2) 在特定网页中调用页面函数
  router.post('/execute/function', async (req, res) => {
    try {
      if (!ensureAuth(req, res)) return;
      const { targetUrl, functionName, args, expectAsync, timeout } = req.body || {};
      if (!targetUrl || !functionName) {
        return res.status(400).json({ success: false, error: 'invalid_params' });
      }
      if (!ensureTargetAllowed(targetUrl)) {
        return res.status(403).json({ success: false, error: 'target_not_allowed' });
      }
      if (!ensureNativeReady(res)) return;

      const requestId = uuidv4();
      sendNativeMessage({
        type: 'execute',
        op: 'function',
        requestId,
        targetUrl,
        payload: { functionName, args: args || [], expectAsync: !!expectAsync, timeout }
      });

      const result = await waitForResultOnce(requestId, timeout);
      return res.json(result);
    } catch (e) {
      log.error('function error', e);
      return res.status(500).json({ success: false, error: 'internal_error' });
    }
  });

  // 3) 在特定网页中执行异步操作（返回 sessionId，通过 SSE 推进度）
  router.post('/execute/async', async (req, res) => {
    try {
      if (!ensureAuth(req, res)) return;
      const { targetUrl, operation, parameters, progressCallback } = req.body || {};
      if (!targetUrl || !operation) {
        return res.status(400).json({ success: false, error: 'invalid_params' });
      }
      if (!ensureTargetAllowed(targetUrl)) {
        return res.status(403).json({ success: false, error: 'target_not_allowed' });
      }
      if (!ensureNativeReady(res)) return;

      const sessionId = uuidv4();
      createSession(sessionId);

      // 通知扩展在页面启动异步任务
      sendNativeMessage({
        type: 'execute',
        op: 'async',
        requestId: sessionId,
        targetUrl,
        payload: { operation, parameters, progressCallback: !!progressCallback }
      });

      return res.json({ success: true, sessionId });
    } catch (e) {
      log.error('async error', e);
      return res.status(500).json({ success: false, error: 'internal_error' });
    }
  });

  // 3.1 订阅异步任务进度（SSE）
  router.get('/async/events/:sessionId', (req, res) => {
    const { sessionId } = req.params;
    subscribe(sessionId, req, res);
  });

  // 4) 在特定网页中建立 EventSource（返回 sessionId，通过 SSE 转发数据）
  router.post('/execute/eventsource', async (req, res) => {
    try {
      if (!ensureAuth(req, res)) return;
      const { targetUrl, streamUrl, events, autoReconnect } = req.body || {};
      if (!targetUrl || !streamUrl) {
        return res.status(400).json({ success: false, error: 'invalid_params' });
      }
      if (!ensureTargetAllowed(targetUrl)) {
        return res.status(403).json({ success: false, error: 'target_not_allowed' });
      }
      if (!ensureNativeReady(res)) return;

      const sessionId = uuidv4();
      createSession(sessionId);
      sendNativeMessage({
        type: 'execute',
        op: 'eventsource',
        requestId: sessionId,
        targetUrl,
        payload: { streamUrl, events: events || [], autoReconnect: !!autoReconnect }
      });
      return res.json({ success: true, sessionId });
    } catch (e) {
      log.error('eventsource error', e);
      return res.status(500).json({ success: false, error: 'internal_error' });
    }
  });

  // 4.1 订阅 EventSource 转发数据（SSE）
  router.get('/eventsource/events/:sessionId', (req, res) => {
    const { sessionId } = req.params;
    subscribe(sessionId, req, res);
  });

  // 扩展回传：进度、完成、结果等（由 index.js 分发）
  process.on('publish:progress', ({ sessionId, progress, message }) => {
    publish(sessionId, 'progress', { type: 'progress', sessionId, progress, message });
  });

  process.on('publish:complete', ({ sessionId, result }) => {
    publish(sessionId, 'complete', { type: 'complete', sessionId, result });
    closeSession(sessionId, 'completed');
  });

  process.on('publish:eventsource', ({ sessionId, event, data }) => {
    publish(sessionId, 'data', { type: 'data', sessionId, event, data });
  });

  return router;
}