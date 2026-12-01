// 两端走 Node 原生 HTTPS 和证书校验，只把底层连接接到本进程的 Astro 服务，无需监听端口。
import https from 'node:https';
import tls from 'node:tls';
import { duplexPair } from 'node:stream';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

process.env.ASTRO_NODE_AUTOSTART = 'disabled';
const { handler } = await import(pathToFileURL(path.resolve('dist/server/entry.mjs')));
const site = https.createServer({ key: readFileSync('tls.key'), cert: readFileSync('tls.crt') }, handler);
const connect = tls.connect;
tls.connect = (options, ...args) => {
  if (options.host !== 'localhost') throw new Error('QA 只访问隔离服务');
  const [client, server] = duplexPair();
  site.emit('connection', server);
  return connect.call(tls, { ...options, socket: client }, ...args);
};
