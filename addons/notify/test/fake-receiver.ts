// Fake-Empfänger für ntfy, Telegram und Webhooks: merkt sich jede Anfrage (Methode, Pfad, Header,
// JSON-Body) und antwortet mit `status`
import { createServer, type IncomingHttpHeaders } from "node:http";
import type { AddressInfo } from "node:net";

export interface ReceivedRequest {
  method: string;
  path: string;
  headers: IncomingHttpHeaders;
  body: unknown;
}

export interface FakeReceiver {
  url: string;
  requests: ReceivedRequest[];
  /** Antwort-Status (Standard 200) */
  status: number;
  close(): Promise<void>;
}

export async function startFakeReceiver(): Promise<FakeReceiver> {
  const fake: FakeReceiver = { url: "", requests: [], status: 200, close: async () => {} };
  const server = createServer((req, res) => {
    const chunks: Buffer[] = [];
    req.on("data", (chunk: Buffer) => chunks.push(chunk));
    req.on("end", () => {
      const text = Buffer.concat(chunks).toString("utf8");
      const body = text ? (JSON.parse(text) as unknown) : null;
      fake.requests.push({
        method: req.method ?? "",
        path: req.url ?? "",
        headers: req.headers,
        body,
      });
      res.writeHead(fake.status, { "content-type": "application/json" });
      res.end(
        JSON.stringify(fake.status < 300 ? { ok: true } : { ok: false, description: "nope" }),
      );
    });
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  fake.url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  fake.close = () => new Promise<void>((resolve) => server.close(() => resolve()));
  return fake;
}
