import TcpSocket from 'react-native-tcp-socket';
import NetInfo from '@react-native-community/netinfo';
import Logger from '@/utils/Logger';

const logger = Logger.withTag('TCPHttpServer');

export const LOCAL_HTTP_PORT = 12346;
export const DEFAULT_LISTEN_TIMEOUT_MS = 3000;
const MAX_REQUEST_HEADER_BYTES = 16 * 1024;

export interface HttpRequest {
  method: string;
  url: string;
  headers: { [key: string]: string };
  body: string;
  remoteAddress?: string;
}

export interface HttpResponse {
  statusCode: number;
  headers: { [key: string]: string };
  body: string;
  headOnly?: boolean;
}

export type RequestHandler = (request: HttpRequest) => HttpResponse | Promise<HttpResponse>;

interface RouteEntry {
  prefix: string;
  handler: RequestHandler;
}

const getUtf8ByteLength = (str: string): number => {
  if (typeof TextEncoder !== 'undefined') {
    return new TextEncoder().encode(str).length;
  }
  let bytes = 0;
  for (let i = 0; i < str.length; i++) {
    const code = str.charCodeAt(i);
    if (code < 0x80) {
      bytes += 1;
    } else if (code < 0x800) {
      bytes += 2;
    } else if (code >= 0xd800 && code <= 0xdbff) {
      bytes += 4;
      i += 1;
    } else {
      bytes += 3;
    }
  }
  return bytes;
};

export const isLoopbackAddress = (address?: string): boolean => {
  if (!address) return false;
  const normalized = address.trim().toLowerCase();
  return (
    normalized === '127.0.0.1' ||
    normalized === '::1' ||
    normalized === '::ffff:127.0.0.1' ||
    normalized === 'localhost'
  );
};

class TCPHttpServer {
  private server: TcpSocket.Server | null = null;
  private isRunning = false;
  private startingPromise: Promise<void> | null = null;
  private listenTimeoutId: ReturnType<typeof setTimeout> | null = null;
  private abortPendingStart: ((error: Error) => void) | null = null;
  private listenTimeoutMs: number;
  private requestHandler: RequestHandler | null = null;
  private routeHandlers: RouteEntry[] = [];
  private activeOwners: Set<string> = new Set();

  constructor(options: { listenTimeoutMs?: number } = {}) {
    this.server = null;
    this.listenTimeoutMs = options.listenTimeoutMs ?? DEFAULT_LISTEN_TIMEOUT_MS;
  }

  private clearListenTimer() {
    if (this.listenTimeoutId) {
      clearTimeout(this.listenTimeoutId);
      this.listenTimeoutId = null;
    }
  }

  private closeServerQuietly(server: TcpSocket.Server | null) {
    if (!server) return;
    try {
      server.close();
    } catch (error) {
      logger.debug('[TCPHttpServer] Error closing server:', error);
    }
    if (this.server === server) {
      this.server = null;
    }
  }

  private parseHttpRequest(data: string, remoteAddress?: string): HttpRequest | null {
    try {
      const headerEndIdx = data.indexOf('\r\n\r\n');
      const headerPart = headerEndIdx >= 0 ? data.slice(0, headerEndIdx) : data;
      const body = headerEndIdx >= 0 ? data.slice(headerEndIdx + 4) : '';
      const lines = headerPart.split('\r\n');
      const requestLine = lines[0].split(' ');

      if (requestLine.length < 3) {
        return null;
      }

      const method = requestLine[0];
      const url = requestLine[1];
      const headers: { [key: string]: string } = {};

      for (let i = 1; i < lines.length; i++) {
        const line = lines[i];
        const colonIndex = line.indexOf(':');
        if (colonIndex > 0) {
          const key = line.substring(0, colonIndex).trim().toLowerCase();
          const value = line.substring(colonIndex + 1).trim();
          headers[key] = value;
        }
      }

      return { method, url, headers, body, remoteAddress };
    } catch (error) {
      logger.info('[TCPHttpServer] Error parsing HTTP request:', error);
      return null;
    }
  }

  private formatHttpResponse(response: HttpResponse, requestMethod?: string): string {
    const statusTexts: { [key: number]: string } = {
      200: 'OK',
      400: 'Bad Request',
      403: 'Forbidden',
      404: 'Not Found',
      405: 'Method Not Allowed',
      500: 'Internal Server Error',
    };

    const statusText = statusTexts[response.statusCode] || 'Unknown';
    const body = response.body || '';
    const isHead = response.headOnly || requestMethod === 'HEAD';
    const headers: { [key: string]: string } = {
      'Content-Length': getUtf8ByteLength(body).toString(),
      'Connection': 'close',
      ...response.headers,
    };

    let httpResponse = `HTTP/1.1 ${response.statusCode} ${statusText}\r\n`;

    for (const [key, value] of Object.entries(headers)) {
      httpResponse += `${key}: ${value}\r\n`;
    }

    httpResponse += '\r\n';
    if (!isHead) {
      httpResponse += body;
    }

    return httpResponse;
  }

  public setRequestHandler(handler: RequestHandler) {
    this.requestHandler = handler;
  }

  public registerRoute(prefix: string, handler: RequestHandler) {
    const existingIdx = this.routeHandlers.findIndex((r) => r.prefix === prefix);
    if (existingIdx >= 0) {
      this.routeHandlers[existingIdx] = { prefix, handler };
    } else {
      this.routeHandlers.push({ prefix, handler });
    }
  }

  public unregisterRoute(prefix: string) {
    this.routeHandlers = this.routeHandlers.filter((r) => r.prefix !== prefix);
  }

  private findHandler(url: string): RequestHandler | null {
    const pathOnly = url.split('?')[0] || '/';
    for (const route of this.routeHandlers) {
      if (pathOnly.startsWith(route.prefix)) {
        return route.handler;
      }
    }
    return this.requestHandler;
  }

  private ensureListening(): Promise<void> {
    if (this.isRunning && this.server) {
      return Promise.resolve();
    }
    if (this.startingPromise) {
      return this.startingPromise;
    }

    // Clean up any stale server instance left behind after an error
    if (this.server) {
      this.closeServerQuietly(this.server);
    }
    this.isRunning = false;

    this.startingPromise = new Promise<void>((resolve, reject) => {
      let settled = false;
      let createdServer: TcpSocket.Server | null = null;

      const failStart = (error: Error) => {
        if (settled) return;
        settled = true;
        this.clearListenTimer();
        if (this.abortPendingStart === failStart) {
          this.abortPendingStart = null;
        }
        this.isRunning = false;
        this.startingPromise = null;
        this.closeServerQuietly(createdServer ?? this.server);
        reject(error);
      };

      this.abortPendingStart = failStart;

      this.listenTimeoutId = setTimeout(() => {
        logger.warn(`[TCPHttpServer] Listen timeout after ${this.listenTimeoutMs}ms on port ${LOCAL_HTTP_PORT}`);
        failStart(new Error(`TCP server listen timeout after ${this.listenTimeoutMs}ms`));
      }, this.listenTimeoutMs);

      try {
        const server = TcpSocket.createServer((socket: TcpSocket.Socket) => {
          logger.debug('[TCPHttpServer] Client connected');

          let requestData = '';
          const remoteAddress = (socket as any)?.remoteAddress as string | undefined;

          socket.on('data', async (data: string | Buffer) => {
            requestData += data.toString();

            if (requestData.length > MAX_REQUEST_HEADER_BYTES && !requestData.includes('\r\n\r\n')) {
              requestData = '';
              try {
                const tooLarge = this.formatHttpResponse({
                  statusCode: 400,
                  headers: { 'Content-Type': 'text/plain' },
                  body: 'Request Header Too Large',
                });
                socket.write(tooLarge);
                socket.end();
              } catch (writeErr) {
                logger.debug('[TCPHttpServer] Failed writing 400 response:', writeErr);
              }
              return;
            }

            // Check if we have a complete HTTP request header
            if (requestData.includes('\r\n\r\n')) {
              const rawRequest = requestData;
              requestData = '';

              try {
                const request = this.parseHttpRequest(rawRequest, remoteAddress);
                if (request) {
                  const handler = this.findHandler(request.url);
                  if (handler) {
                    const response = await handler(request);
                    const httpResponse = this.formatHttpResponse(response, request.method);
                    socket.write(httpResponse);
                  } else {
                    const notFoundResponse = this.formatHttpResponse(
                      {
                        statusCode: 404,
                        headers: { 'Content-Type': 'text/plain' },
                        body: 'Not Found',
                      },
                      request.method
                    );
                    socket.write(notFoundResponse);
                  }
                } else {
                  const errorResponse = this.formatHttpResponse({
                    statusCode: 400,
                    headers: { 'Content-Type': 'text/plain' },
                    body: 'Bad Request',
                  });
                  socket.write(errorResponse);
                }
              } catch (error) {
                logger.info('[TCPHttpServer] Error handling request:', error);
                try {
                  const errorResponse = this.formatHttpResponse({
                    statusCode: 500,
                    headers: { 'Content-Type': 'text/plain' },
                    body: 'Internal Server Error',
                  });
                  socket.write(errorResponse);
                } catch (writeErr) {
                  logger.debug('[TCPHttpServer] Failed writing 500 response:', writeErr);
                }
              }

              try {
                socket.end();
              } catch (endErr) {
                logger.debug('[TCPHttpServer] Failed ending socket:', endErr);
              }
            }
          });

          socket.on('error', (error: Error) => {
            logger.info('[TCPHttpServer] Socket error:', error);
          });

          socket.on('close', () => {
            logger.debug('[TCPHttpServer] Client disconnected');
          });
        });

        createdServer = server;
        this.server = server;

        server.on('error', (error: Error) => {
          logger.info('[TCPHttpServer] Server error:', error);
          if (this.server === server) {
            this.isRunning = false;
            this.startingPromise = null;
            this.closeServerQuietly(server);
          }
          if (!settled) {
            settled = true;
            this.clearListenTimer();
            if (this.abortPendingStart === failStart) {
              this.abortPendingStart = null;
            }
            reject(error);
          }
        });

        server.listen({ port: LOCAL_HTTP_PORT, host: '0.0.0.0' }, () => {
          if (settled || this.server !== server) {
            if (this.server !== server) {
              this.closeServerQuietly(server);
            }
            return;
          }
          settled = true;
          this.clearListenTimer();
          if (this.abortPendingStart === failStart) {
            this.abortPendingStart = null;
          }
          logger.debug(`[TCPHttpServer] Server listening on 0.0.0.0:${LOCAL_HTTP_PORT}`);
          this.isRunning = true;
          this.startingPromise = null;
          resolve();
        });
      } catch (error) {
        logger.info('[TCPHttpServer] Failed to start server:', error);
        failStart(error instanceof Error ? error : new Error(String(error)));
      }
    });

    return this.startingPromise;
  }

  public async start(owner = 'remote'): Promise<string> {
    const netState = await NetInfo.fetch();
    let ipAddress: string | null = null;

    if (netState.type === 'wifi' || netState.type === 'ethernet') {
      ipAddress = (netState.details as any)?.ipAddress ?? null;
    }

    if (!ipAddress) {
      throw new Error('无法获取IP地址，请确认设备已连接到WiFi或以太网。');
    }

    await this.ensureListening();
    this.activeOwners.add(owner);
    return `http://${ipAddress}:${LOCAL_HTTP_PORT}`;
  }

  /**
   * Start listening for local loopback consumers (e.g. exo-av ad-filtered playlists)
   * without requiring a WiFi/Ethernet IP address from NetInfo.
   */
  public async startLocal(owner = 'adfilter'): Promise<string> {
    await this.ensureListening();
    this.activeOwners.add(owner);
    return `http://127.0.0.1:${LOCAL_HTTP_PORT}`;
  }

  public stop(owner?: string) {
    if (owner) {
      this.activeOwners.delete(owner);
      if (this.activeOwners.size > 0) {
        logger.debug(`[TCPHttpServer] Keeping server running for remaining owners: ${Array.from(this.activeOwners).join(',')}`);
        return;
      }
    } else {
      this.activeOwners.clear();
    }

    const hadState = Boolean(this.server || this.isRunning || this.startingPromise || this.listenTimeoutId);
    this.clearListenTimer();

    if (this.abortPendingStart) {
      const abort = this.abortPendingStart;
      this.abortPendingStart = null;
      abort(new Error('TCP server stopped'));
    }

    const serverToClose = this.server;
    this.server = null;
    this.isRunning = false;
    this.startingPromise = null;
    this.closeServerQuietly(serverToClose);

    if (hadState) {
      logger.debug('[TCPHttpServer] Server stopped');
    }
  }

  public getIsRunning(): boolean {
    return this.isRunning;
  }
}

export const sharedTcpHttpServer = new TCPHttpServer();
export default TCPHttpServer;
