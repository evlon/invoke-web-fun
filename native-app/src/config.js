import fs from 'fs';
import path from 'path';
import os from 'os';

export const SERVER_PORT = 61171;
export const API_TOKEN = process.env.INVOKE_WEB_FUN_API_TOKEN || 'change-me';
export const DEFAULT_TIMEOUT_MS = 30000;

// 目标网页白名单（glob pattern）
export const allowedTargets = [
  'https://httpbin.org/*',
  'http://localhost:61171/*',
  'https://example.com/*',
  'https://admin.example.com/*',
  'https://data.example.com/import',
  'https://monitor.example.com/dashboard',
  'https://chat.deepseek.com/*'
];

// 日志级别：silent | info | debug
let LOG_LEVEL = (process.env.INVOKE_WEB_FUN_LOG_LEVEL || 'silent').toLowerCase();
// 日志输出目标：'stderr' | 'file' | 'none'
let LOG_SINK = (process.env.INVOKE_WEB_FUN_LOG_SINK || 'stderr').toLowerCase();

function writeStderr(parts) {
  try {
    const line = parts.map(x => (typeof x === 'string' ? x : JSON.stringify(x))).join(' ');
    process.stderr.write(line + '\n');
  } catch {}
}

export function setLogLevel(level) {
  LOG_LEVEL = (level || 'silent').toLowerCase();
}

export function setLogSink(sink) {
  LOG_SINK = (sink || 'stderr').toLowerCase();
}

let fileStream = null;
let logFilePath = null;

function resolvePath(p) {
  if (!p) return p;
  if (p.startsWith('~')) return path.join(os.homedir(), p.slice(1));
  return p;
}

export function setLogFile(p) {
  try {
    const full = resolvePath(p);
    const dir = path.dirname(full);
    fs.mkdirSync(dir, { recursive: true });
    fileStream = fs.createWriteStream(full, { flags: 'a' });
    logFilePath = full;
  } catch (e) {
    try { process.stderr.write('[ERROR] Cannot set log file: ' + (e?.message || String(e)) + '\n'); } catch {}
  }
}

function writeFile(level, parts) {
  if (!fileStream) return;
  const ts = new Date().toISOString();
  const line = [ts, `[${level}]`, ...parts.map(x => (typeof x === 'string' ? x : JSON.stringify(x)))].join(' ') + '\n';
  try { fileStream.write(line); } catch {}
}

export const log = {
  info: (...a) => {
    if (LOG_LEVEL === 'info' || LOG_LEVEL === 'debug') {
      if (LOG_SINK === 'stderr') writeStderr(['[INFO]', ...a]);
      if (LOG_SINK === 'file') writeFile('INFO', a);
    }
  },
  warn: (...a) => {
    if (LOG_LEVEL !== 'silent') {
      if (LOG_SINK === 'stderr') writeStderr(['[WARN]', ...a]);
      if (LOG_SINK === 'file') writeFile('WARN', a);
    }
  },
  error: (...a) => {
    if (LOG_SINK === 'stderr') writeStderr(['[ERROR]', ...a]);
    if (LOG_SINK === 'file') writeFile('ERROR', a);
  },
  debug: (...a) => {
    if (LOG_LEVEL === 'debug') {
      if (LOG_SINK === 'stderr') writeStderr(['[DEBUG]', ...a]);
      if (LOG_SINK === 'file') writeFile('DEBUG', a);
    }
  }
};

export function shouldLogInteractions() {
  return LOG_LEVEL === 'debug';
}