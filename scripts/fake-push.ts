import { createECDH, randomBytes } from "node:crypto";
import { createServer, type Server } from "node:http";
import { createRequire } from "node:module";
import type { AddressInfo } from "node:net";
import type { Device, Note } from "../src/push.ts";

const { decrypt } = createRequire(createRequire(import.meta.url).resolve("web-push"))("http_ece") as { decrypt(body: Buffer, how: object): Buffer };
/** A push service on this computer, for the tests. It reads what came, as the device does: each device has its own keys. */
export async function fakePush() {
  const got: { name: string; note: Note }[] = [], keys = new Map<string, { ecdh: ReturnType<typeof createECDH>; auth: string }>();
  const server: Server = createServer(async (req, res) => {
    const name = req.url!.slice(1), key = keys.get(name)!, parts: Buffer[] = []; for await (const part of req) parts.push(part as Buffer);
    got.push({ name, note: JSON.parse(decrypt(Buffer.concat(parts), { version: "aes128gcm", privateKey: key.ecdh, authSecret: key.auth }).toString()) }); res.writeHead(201).end();
  });
  await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
  return {
    got, port: (server.address() as AddressInfo).port, close: () => server.close(),
    device(name: string, more: Partial<Device> = {}): Device {
      const ecdh = createECDH("prime256v1"), p256dh = ecdh.generateKeys().toString("base64url"), auth = randomBytes(16).toString("base64url"); keys.set(name, { ecdh, auth });
      return { endpoint: `https://push.example.com/${name}`, keys: { p256dh, auth }, done: true, ...more };
    },
  };
}
