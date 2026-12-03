import type { IncomingMessage, ServerResponse } from "node:http";

type ParsedRequest = IncomingMessage & { body?: unknown; _body?: boolean };

/**
 * Express' JSON parser (registered by Nest) caps bodies at 100 kB. Catalog imports carry a whole file, so this
 * middleware parses JSON up to `limit` bytes only for the matching paths; the default parser then skips the
 * request because it is already marked as parsed. Everything else keeps the small default limit.
 */
export function largeJsonBody(pathPattern: RegExp, limit: number) {
  return (request: ParsedRequest, response: ServerResponse, next: (error?: unknown) => void) => {
    const path = (request.url ?? "").split("?")[0];
    const type = request.headers["content-type"] ?? "";
    if (request.method !== "POST" || !pathPattern.test(path) || !/^application\/json\b/i.test(type)) {
      next();
      return;
    }
    const declared = Number(request.headers["content-length"]);
    if (Number.isFinite(declared) && declared > limit) {
      reject(response, 413, "The file is too large.");
      request.resume();
      return;
    }
    const chunks: Buffer[] = [];
    let size = 0;
    let failed = false;
    request.on("data", (chunk: Buffer) => {
      size += chunk.length;
      if (size > limit && !failed) {
        failed = true;
        reject(response, 413, "The file is too large.");
      }
      if (!failed) {
        chunks.push(chunk);
      }
    });
    request.on("error", (error) => {
      if (!failed) {
        failed = true;
        next(error);
      }
    });
    request.on("end", () => {
      if (failed) {
        return;
      }
      try {
        const text = Buffer.concat(chunks).toString("utf8");
        request.body = text === "" ? {} : JSON.parse(text);
        request._body = true;
        next();
      } catch {
        reject(response, 400, "The request body is not valid JSON.");
      }
    });
  };
}

function reject(response: ServerResponse, statusCode: number, message: string) {
  if (!response.headersSent) {
    response.writeHead(statusCode, { "Content-Type": "application/json", Connection: "close" });
    response.end(JSON.stringify({ statusCode, message }));
  }
}
