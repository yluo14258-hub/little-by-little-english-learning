import WebSocket from 'ws';
import type { ClientOptions } from 'ws';
import type { ClientRequestArgs } from 'node:http';
import { generateSecMsGecV2 } from './edge-token';
import { ProviderError } from './provider-error';

type WebSocketProtocols = string | string[] | undefined;

function handshakeError(status: number): ProviderError {
  if (status === 403) return new ProviderError('edge-handshake-rejected', 'Edge TTS 拒绝了语音连接（HTTP 403），请稍后重试。', 502);
  if (status === 429) return new ProviderError('edge-rate-limited', 'Edge TTS 请求过于频繁（HTTP 429），请稍后重试。', 429);
  return new ProviderError('edge-handshake-failed', `Edge TTS 连接失败（HTTP ${status}）。`, 502);
}

function terminateQuietly(socket: WebSocket) {
  // ws can emit an `error` after terminate() while still CONNECTING. The
  // request has already settled, so consume that expected cancellation error.
  const ignoreTerminationError = () => {};
  socket.once('error', ignoreTerminationError);
  try { socket.terminate(); } catch { socket.removeListener('error', ignoreTerminationError); }
}

/** Build the package's supported custom connection hook with v2 auth and bounded setup. */
export function createEdgeV2Connect(
  signal: AbortSignal,
  onSocket: (socket: WebSocket) => void,
  timeoutMs = 10_000,
  makeSocket: (url: URL, options?: ClientOptions | ClientRequestArgs) => WebSocket = (url, options) => new WebSocket(url, options as ClientOptions),
) {
  return async (input: string | URL, _protocols?: WebSocketProtocols, options?: ClientOptions | ClientRequestArgs): Promise<WebSocket> => {
    if (signal.aborted) throw new ProviderError('cancelled', '播放请求已取消。', 499);

    const url = new URL(input);
    const credentials = generateSecMsGecV2();
    url.searchParams.set('Sec-MS-GEC', credentials.token);
    url.searchParams.set('Sec-MS-GEC-Version', credentials.version);

    const socket = makeSocket(url, options);
    onSocket(socket);

    return await new Promise<WebSocket>((resolve, reject) => {
      let settled = false;
      const cleanup = () => {
        clearTimeout(timer);
        signal.removeEventListener('abort', abort);
        socket.removeListener('open', onOpen);
        socket.removeListener('error', onError);
        socket.removeListener('close', onClose);
        socket.removeListener('unexpected-response', onUnexpectedResponse);
      };
      const finish = (error?: ProviderError) => {
        if (settled) return;
        settled = true;
        cleanup();
        if (error) {
          terminateQuietly(socket);
          reject(error);
        } else resolve(socket);
      };
      const onOpen = () => finish();
      const onError = () => finish(new ProviderError('edge-connect-failed', '无法连接 Edge TTS 语音服务，请检查网络后重试。', 502));
      const onClose = (code: number, _reason: Buffer) => finish(new ProviderError('edge-connect-closed', `Edge TTS 在连接完成前关闭了连接（${code}）。`, 502));
      const onUnexpectedResponse = (_request: unknown, response: import('http').IncomingMessage) => finish(handshakeError(response.statusCode ?? 502));
      const abort = () => finish(new ProviderError('cancelled', '播放请求已取消。', 499));
      const timer = setTimeout(() => finish(new ProviderError('edge-connect-timeout', 'Edge TTS 连接超时，请重试。', 504)), timeoutMs);

      socket.once('open', onOpen);
      socket.once('error', onError);
      socket.once('close', onClose);
      socket.once('unexpected-response', onUnexpectedResponse);
      signal.addEventListener('abort', abort, { once: true });
    });
  };
}
