// HTTP-POST an die Tapo-Firmware. Sie erkennt Header nur in üblicher Schreibweise
// (`Content-Length`, nicht `content-length`) und antwortet sonst mit 400. fetch (undici) sendet
// Header-Namen immer klein, node:http übernimmt die Schreibweise wie angegeben.
// Übernommen aus evcc-addon-switches-tapo (src/server/tapo/http.ts); Timeout für die
// ganze Anfrage samt Antwort über `AbortSignal` statt über einen globalen Timer, Content-Type wählbar (TPAP-Anmeldung sendet JSON)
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
  const signal = AbortSignal.timeout(options.timeoutMs);
  return new Promise((resolve, reject) => {
    // Nach dem Abbruch melden Anfrage bzw. Antwort nur „aborted“: stattdessen eine verständliche Meldung
    const fail = (err: Error) =>
      reject(signal.aborted ? new Error(`no response within ${options.timeoutMs / 1000} s`) : err);
    const req = http.request(url, {
      signal,
      method: "POST",
      headers: headersFor(body, options),
      agent: false,
    });
    req.on("error", fail);
    req.on(
      "response",
      (res) => void readAll(res).then((data) => resolve(toResult(res, data)), fail),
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
