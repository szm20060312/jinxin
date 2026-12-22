// 本地 Vite 服务使用独立、临时的内存 KV，生产构建不包含此适配器。
import { onRequest } from '../edge-functions/api/auth/[[default]].js';

export default function localAuth() {
  function install(server) {
    const entries = new Map();
    globalThis.jinxin_kv = {
      async get(key, type) {
        const value = entries.get(key);
        return value === undefined ? null : type === 'json' ? JSON.parse(value) : value;
      },
      async put(key, value) {
        entries.set(key, value);
      },
    };
    server.middlewares.use((req, res, next) => {
      if (!req.url?.startsWith('/api/auth/')) return next();
      void (async () => {
        try {
          const chunks = [];
          let size = 0;
          for await (const chunk of req) {
            size += chunk.length;
            if (size > 16384) {
              res.statusCode = 413;
              res.end(JSON.stringify({ success: false, error: '请求过大' }));
              return;
            }
            chunks.push(chunk);
          }
          const method = req.method ?? 'GET';
          const request = new Request('http://localhost' + req.url, {
            method,
            headers: { 'Content-Type': 'application/json' },
            body: ['GET', 'HEAD', 'OPTIONS'].includes(method) ? undefined : Buffer.concat(chunks),
          });
          const response = await onRequest({ request });
          res.statusCode = response.status;
          response.headers.forEach((value, key) => res.setHeader(key, value));
          res.end(await response.text());
        } catch {
          res.statusCode = 500;
          res.setHeader('Content-Type', 'application/json');
          res.end(JSON.stringify({ success: false, error: '本地认证暂不可用' }));
        }
      })();
    });
  }
  return { name: 'jinxin-local-auth', apply: 'serve', configureServer: install, configurePreviewServer: install };
}
