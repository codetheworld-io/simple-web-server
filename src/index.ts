import net from 'net';
import { Buffer } from 'buffer';

type HttpRequest = {
  method: string;
  path: string;
  version: string;
  headers: Record<string, string>;
  body: string;
};

type HttpResponse = {
  status: number;
  headers?: Record<string, string>;
  body?: string;
};

class ConnectionManager {
  private requestCount = 0;
  private lastActiveAt = Date.now();

  constructor(
    private readonly maxRequests: number = 10,
    private readonly idleTimeoutMs: number = 60_000,
  ) {
  }

  onRequest() {
    this.requestCount++;
    this.lastActiveAt = Date.now();
  }

  shouldKeepAlive(): boolean {
    if (this.requestCount >= this.maxRequests) {
      return false;
    }

    return (Date.now() - this.lastActiveAt) <= this.idleTimeoutMs;
  }
}

function parseHttpRequest(buffer: Buffer): HttpRequest {
  const text = buffer.toString('utf-8');
  const [headerPart, body = ''] = text.split('\r\n\r\n');

  const lines = headerPart.split('\r\n');
  const [method, path, version] = lines[0].split(' ');

  const headers: Record<string, string> = {};

  for (let i = 1; i < lines.length; i++) {
    const [key, value] = lines[i].split(': ');
    if (key && value) {
      headers[key.toLowerCase()] = value;
    }
  }

  return {
    method,
    path,
    version,
    headers,
    body,
  };
}

function serializeResponse(
  res: HttpResponse,
  keepAlive: boolean,
): string {
  const body = res.body ?? '';
  const headers = res.headers ?? {};

  const statusText =
    res.status === 200 ? 'OK' :
      res.status === 404 ? 'Not Found' :
        'Internal Server Error';

  const responseLines = [
    `HTTP/1.1 ${res.status} ${statusText}`,
    `Content-Length: ${Buffer.byteLength(body)}`,
    `Connection: ${keepAlive ? 'keep-alive' : 'close'}`,
    ...Object.entries(headers).map(([k, v]) => `${k}: ${v}`),
    '',
    body,
  ];

  return responseLines.join('\r\n');
}

function handleRequest(req: HttpRequest): HttpResponse {
  if (req.method === 'GET' && req.path === '/') {
    return {
      status: 200,
      headers: { 'Content-Type': 'text/plain' },
      body: 'Hello from a raw TCP HTTP server!',
    };
  }

  if (req.method === 'GET' && req.path === '/health') {
    return {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        status: 'ok',
        time: new Date().toISOString(),
      }),
    };
  }

  if (req.method === 'POST' && req.path === '/echo') {
    return {
      status: 200,
      headers: { 'Content-Type': 'text/plain' },
      body: `You sent:\n${req.body}`,
    };
  }

  return {
    status: 404,
    headers: { 'Content-Type': 'text/plain' },
    body: '404 - Route not found',
  };
}

const server = net.createServer((socket) => {
  console.log('Client connected');

  const connectionManager = new ConnectionManager();
  const chunks: Buffer[] = [];

  socket.on('data', (chunk: Buffer) => {
    chunks.push(chunk);

    const data = Buffer.concat(chunks);

    // Basic end-of-request detection
    if (!data.includes('\r\n\r\n')) {
      return;
    }

    try {
      const request = parseHttpRequest(data);
      console.log(`${request.method} ${request.path}`);

      connectionManager.onRequest();

      const response = handleRequest(request);
      const keepAlive = connectionManager.shouldKeepAlive();

      const serialized = serializeResponse(response, keepAlive);
      socket.write(serialized);

      chunks.length = 0;

      if (!keepAlive) {
        socket.end();
      }
    } catch (err) {
      socket.write(
        serializeResponse(
          { status: 500, body: 'Internal Server Error' },
          false,
        ),
      );
      socket.end();
    }
  });

  socket.on('end', () => {
    console.log('Client disconnected');
  });

  socket.on('error', (err) => {
    console.error('Socket error:', err.message);
  });
});

const PORT = 3000;

server.listen(PORT, () => {
  console.log(`HTTP server running on tcp://localhost:${PORT}`);
});
