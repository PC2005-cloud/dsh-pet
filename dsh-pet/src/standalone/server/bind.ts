/**
 * 本机回环端口绑定：从首选端口起顺延，不把端口冲突留给调用方处理。
 * @module dsh-pet/src/standalone/server/bind
 */
import type { Server as HttpServer } from 'node:http';

import { PORT_SCAN_LIMIT } from './options.ts';

/**
 * 在 `127.0.0.1` 上绑定首选端口，遇到 `EADDRINUSE` 时向后顺延。
 *
 * @param server - 尚未监听的 HTTP 服务。
 * @param preferred - 首选端口；`0` 表示交给系统分配。
 * @param onFallback - 实际端口与首选不同且首选非 0 时调用。
 * @returns 实际监听端口。
 * @throws 连续 `PORT_SCAN_LIMIT` 个端口都被占用，或绑定出现其他错误。
 */
export async function bindLoopbackFirstFree(
  server: HttpServer,
  preferred: number,
  onFallback?: (preferred: number, bound: number) => void,
): Promise<number> {
  for (let port = preferred; port < preferred + PORT_SCAN_LIMIT; port += 1) {
    try {
      await new Promise<void>((accept, reject) => {
        const onError = (error: Error): void => {
          server.off('listening', onListening);
          reject(error);
        };
        const onListening = (): void => {
          server.off('error', onError);
          accept();
        };
        server.once('error', onError);
        server.once('listening', onListening);
        server.listen(port, '127.0.0.1');
      });
      const address = server.address();
      const bound = typeof address === 'object' && address !== null ? address.port : port;
      if (preferred > 0 && bound !== preferred) onFallback?.(preferred, bound);
      return bound;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'EADDRINUSE') throw error;
    }
  }
  throw new Error(`从 ${preferred} 起连续 ${PORT_SCAN_LIMIT} 个端口都被占用`);
}
