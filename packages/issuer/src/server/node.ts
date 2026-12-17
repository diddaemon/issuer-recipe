import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { readFile, stat } from "node:fs/promises";
import { extname, join, normalize, resolve, sep } from "node:path";
import { Readable } from "node:stream";
import { action, resource, type Operation } from "effection";
import type { RequestInfo } from "./http.ts";

type Handler = (request: Request, info: RequestInfo) => Promise<Response>;

/** Serve a fetch handler on Node's HTTP server for as long as the calling scope lives. */
export function useNodeServer(handler: Handler, options: { port: number; host?: string }): Operation<{ port: number }> {
  return resource(function* (provide) {
    const server = createServer((req, res) => {
      void respond(handler, req, res);
    });
    const port = yield* action<number>((done, fail) => {
      server.once("error", fail);
      server.listen(options.port, options.host ?? "127.0.0.1", () => {
        const address = server.address();
        done(typeof address === "object" && address ? address.port : options.port);
      });
      return () => {};
    });
    try {
      yield* provide({ port });
    } finally {
      server.closeAllConnections();
      server.close();
    }
  });
}

async function respond(handler: Handler, req: IncomingMessage, res: ServerResponse) {
  try {
    const url = new URL(req.url ?? "/", `http://${req.headers.host ?? "localhost"}`);
    const headers = new Headers();
    for (const [name, value] of Object.entries(req.headers)) {
      if (Array.isArray(value)) for (const item of value) headers.append(name, item);
      else if (value !== undefined) headers.set(name, value);
    }
    const hasBody = req.method !== "GET" && req.method !== "HEAD";
    const request = new Request(url, {
      method: req.method,
      headers,
      body: hasBody ? (Readable.toWeb(req) as ReadableStream<Uint8Array>) : undefined,
      duplex: hasBody ? "half" : undefined,
    } as RequestInit);
    const response = await handler(request, { clientAddress: req.socket.remoteAddress });
    const out: Record<string, string | string[]> = {};
    response.headers.forEach((value, name) => {
      if (name !== "set-cookie") out[name] = value;
    });
    const cookies = response.headers.getSetCookie();
    if (cookies.length) out["set-cookie"] = cookies;
    res.writeHead(response.status, out);
    if (req.method === "HEAD" || !response.body) return void res.end();
    const body = Buffer.from(await response.arrayBuffer());
    res.end(body);
  } catch {
    if (!res.headersSent) res.writeHead(500, { "content-type": "text/plain" });
    res.end("error");
  }
}

const TYPES: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".webp": "image/webp",
  ".ico": "image/x-icon",
  ".json": "application/json",
  ".woff2": "font/woff2",
  ".txt": "text/plain; charset=utf-8",
};

/**
 * Serve a built single-page app from `dir`: files as they are, and `index.html` for any path
 * without an extension, so the app's own routes load. `basePath` is stripped first.
 */
export function staticAssets(dir: string, options: { basePath?: string; csp?: string } = {}) {
  const root = resolve(dir);
  const basePath = options.basePath ?? "";
  const csp = options.csp ??
    "default-src 'self'; img-src 'self' data:; style-src 'self' 'unsafe-inline'; script-src 'self'; connect-src 'self'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'; form-action 'self'";
  return async (request: Request): Promise<Response> => {
    const url = new URL(request.url);
    let path = decodeURIComponent(url.pathname.slice(basePath.length) || "/");
    if (path.includes("\0")) return new Response("Not found", { status: 404 });
    const isFile = /\.[a-z0-9]+$/i.test(path);
    if (!isFile) path = "/index.html";
    const file = normalize(join(root, path));
    if (file !== root && !file.startsWith(root + sep)) return new Response("Not found", { status: 404 });
    try {
      if (!(await stat(file)).isFile()) throw new Error();
      const body = await readFile(file);
      const type = TYPES[extname(file).toLowerCase()] ?? "application/octet-stream";
      const immutable = path.startsWith("/assets/");
      return new Response(new Uint8Array(body), {
        headers: {
          "content-type": type,
          "cache-control": immutable ? "public, max-age=31536000, immutable" : "no-cache",
          ...(type.startsWith("text/html") ? { "content-security-policy": csp } : {}),
        },
      });
    } catch {
      return new Response("Not found", { status: 404, headers: { "content-type": "text/plain" } });
    }
  };
}
