/**
 * 本机 HTTP 的访问边界：回环 Host 与跨站请求校验。
 *
 * 负责判定请求能否进入路由，并清掉上游写出的宽 CORS 头；不处理业务语义。
 * 必须始终成立：只接受当前回环地址，跨站来源在进入处理器前被拒绝。
 * @module dsh-pet/src/standalone/request-security
 */
import type { IncomingMessage, ServerResponse } from 'node:http';

/** 请求安全门面。 */
export interface RequestSecurity {
  /** 判定请求是否放行；拒绝时已经写好响应。 */
  authorize(req: IncomingMessage, res: ServerResponse, allowFileOrigin?: boolean): boolean;
}

/** 回一个结构化错误并返回 false，便于调用方直接 return。 */
export function rejectRequest(res: ServerResponse, status: number, error: string): false {
  res.writeHead(status, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' });
  res.end(JSON.stringify({ error }));
  return false;
}

/** 创建请求安全门面。 */
export function createRequestSecurity(): RequestSecurity {
  return {
    authorize(req, res, allowFileOrigin = false) {
      const host = req.headers.host;
      const port = req.socket.localPort;
      if (!port || (host !== `127.0.0.1:${port}` && host !== `localhost:${port}`)) {
        return rejectRequest(res, 403, '仅允许当前本机地址');
      }
      // 同一渲染器加载媒体时可能完全不带 Origin，只有这种情况才放行。
      // 字体这类强制 CORS 的子资源，Chromium 从 file:// 页面发出的是 `file://` 本身——
      // 既不是 null 也不是省略，漏掉它会让打包应用的字体一律 403。
      const fileOrigin =
        allowFileOrigin &&
        (req.headers.origin === 'null' || req.headers.origin === undefined || req.headers.origin === 'file://');
      if (
        !fileOrigin &&
        ((req.headers.origin !== undefined && req.headers.origin !== `http://${host}`) ||
          req.headers['sec-fetch-site'] === 'cross-site')
      ) {
        return rejectRequest(res, 403, '不允许跨站请求');
      }
      // 插件路由会解码路径；这里提前拒绝畸形编码，避免把 URIError 留到业务层。
      try {
        decodeURIComponent(new URL(req.url ?? '/', 'http://127.0.0.1').pathname);
      } catch {
        return rejectRequest(res, 400, '请求地址无效');
      }
      return true;
    },
  };
}

/** 清掉上游写出的宽 CORS 头，并补上安全响应头。 */
export function secureResponse(res: ServerResponse, pathname?: string): void {
  const writeHead = res.writeHead.bind(res);
  const isPublicOp = pathname === '/' || pathname === '/health';
  res.writeHead = ((status: number, ...args: unknown[]) => {
    const filtered = isPublicOp
      ? args
      : args.map((value) => {
          if (Array.isArray(value)) {
            return value.reduce<string[]>((result, item, index) => {
              if (index % 2 === 0 && !String(item).toLowerCase().startsWith('access-control-')) {
                return [...result, String(item), String(value[index + 1])];
              }
              return result;
            }, []);
          }
          if (value !== null && typeof value === 'object') {
            return Object.fromEntries(
              Object.entries(value).filter(([name]) => !name.toLowerCase().startsWith('access-control-')),
            );
          }
          return value;
        });
    if (!isPublicOp) {
      for (const name of res.getHeaderNames()) {
        if (name.toLowerCase().startsWith('access-control-')) res.removeHeader(name);
      }
    }
    res.setHeader('x-content-type-options', 'nosniff');
    res.setHeader('referrer-policy', 'no-referrer');
    res.setHeader('cache-control', 'no-store');
    return Reflect.apply(writeHead, res, [status, ...filtered]);
  }) as typeof res.writeHead;
}
