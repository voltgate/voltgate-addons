// HTTP-POST an die Tapo-Firmware. Sie erkennt Header nur in üblicher Schreibweise
// (`Content-Length`, nicht `content-length`) und antwortet sonst mit 400. fetch (undici) sendet
// Header-Namen immer klein, node:http übernimmt die Schreibweise wie angegeben.
// Übernommen aus evcc-addon-switches-tapo (src/server/tapo/http.ts); Timeout über den Socket
// statt über einen globalen Timer, Content-Type wählbar (TPAP-Anmeldung sendet JSON)
import http, { type IncomingMessage } from "node:http";

export interface PostResult {
  status: number;
  body: Buffer;
  setCookie: string[];
}

export interface PostOptions {
  cookie?: string;
  contentType?: string;
  timeoutMs: number;
}

/** POST ohne Keep-Alive; Netzfehler und Timeout ergeben einen Error mit verständlicher Meldung */
export function postBinary(url: string, body: Buffer, options: PostOptions): Promise<PostResult> {
  return new Promise((resolve, reject) => {
    const req = http.request(url, {
      method: "POST",
      headers: headersFor(body, options),
      agent: false,
    });
    req.setTimeout(options.timeoutMs, () =>
      req.destroy(new Error(`no response within ${options.timeoutMs / 1000} s`)),
    );
    req.on("error", reject);
    req.on(
      "response",
      (res) => void readAll(res).then((data) => resolve(toResult(res, data)), reject),
    );
    req.end(body);
  });
}

function toResult(res: IncomingMessage, body: Buffer): PostResult {
  return { status: res.statusCode ?? 0, body, setCookie: res.headers["set-cookie"] ?? [] };
}

function headersFor(body: Buffer, options: PostOptions): http.OutgoingHttpHeaders {
  return {
    "Content-Type": options.contentType ?? "application/octet-stream",
    "Content-Length": body.length,
    ...(options.cookie ? { Cookie: options.cookie } : {}),
    Connection: "close",
  };
}

function readAll(res: IncomingMessage): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    res.on("data", (chunk: Buffer) => chunks.push(chunk));
    res.once("end", () => resolve(Buffer.concat(chunks)));
    res.once("error", reject);
  });
}
