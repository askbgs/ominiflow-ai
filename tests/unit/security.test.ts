import { afterAll, beforeAll, describe, expect, it } from "vitest";
import http from "node:http";
import type { AddressInfo } from "node:net";
import { assertSafeUrl, guardedLookup, decryptJson, encryptJson, isPrivateIp, redact, safeFetch, SsrfBlockedError } from "@ominiflow/shared";
import { buildStatement } from "@ominiflow/nodes";

const KEY = Buffer.alloc(32, 7).toString("base64");

describe("credential encryption", () => {
  it("round-trips with AES-256-GCM", () => {
    const blob = encryptJson({ apiKey: "sk-secret-123" }, "ws-1", KEY);
    expect(blob).not.toContain("sk-secret");
    expect(decryptJson(blob, "ws-1", KEY)).toEqual({ apiKey: "sk-secret-123" });
  });
  it("fails for another tenant (AAD) or tampered data", () => {
    const blob = encryptJson({ a: 1 }, "ws-1", KEY);
    expect(() => decryptJson(blob, "ws-2", KEY)).toThrow();
    const buf = Buffer.from(blob, "base64");
    buf[buf.length - 1] ^= 1;
    expect(() => decryptJson(buf.toString("base64"), "ws-1", KEY)).toThrow();
  });
  it("rejects bad keys", () => {
    expect(() => encryptJson({}, "x", Buffer.alloc(16).toString("base64"))).toThrow(/32 bytes/);
  });
});

describe("SSRF protection", () => {
  it("classifies private addresses", () => {
    for (const ip of ["127.0.0.1", "10.1.2.3", "172.16.5.4", "192.168.1.1", "169.254.169.254", "0.0.0.0", "::1", "fd00::1", "fe80::1", "::ffff:127.0.0.1", "100.64.0.1"]) {
      expect(isPrivateIp(ip), ip).toBe(true);
    }
    for (const ip of ["8.8.8.8", "1.1.1.1", "2606:4700:4700::1111"]) expect(isPrivateIp(ip), ip).toBe(false);
  });

  it("blocks dangerous URLs", () => {
    delete process.env.ALLOW_PRIVATE_NETWORK_REQUESTS;
    for (const u of ["http://localhost/x", "http://127.0.0.1:6379", "http://169.254.169.254/latest/meta-data", "file:///etc/passwd", "http://metadata.google.internal/", "http://[::1]/", "http://user:pw@example.com", "http://postgres.railway.internal"]) {
      expect(() => assertSafeUrl(u), u).toThrow(SsrfBlockedError);
    }
    expect(assertSafeUrl("https://api.example.com/v1").hostname).toBe("api.example.com");
  });

  describe("at connect time and across redirects", () => {
    let server: http.Server;
    let port: number;
    beforeAll(async () => {
      server = http.createServer((req, res) => {
        if (req.url === "/redirect") {
          res.writeHead(302, { location: "http://169.254.169.254/latest" });
          return res.end();
        }
        res.end("ok");
      });
      await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
      port = (server.address() as AddressInfo).port;
    });
    afterAll(() => new Promise<void>((r) => server.close(() => r())));

    it("rejects hostnames whose DNS answer is private (checked at connect time)", async () => {
      delete process.env.ALLOW_PRIVATE_NETWORK_REQUESTS;
      const err = await new Promise<Error | null>((res) => guardedLookup("localhost", {}, (e) => res(e)));
      expect(err).toBeInstanceOf(SsrfBlockedError);
    });

    it("blocks private targets by default and allows them only when explicitly enabled", async () => {
      delete process.env.ALLOW_PRIVATE_NETWORK_REQUESTS;
      await expect(safeFetch(`http://127.0.0.1:${port}/`)).rejects.toThrow(SsrfBlockedError);
      process.env.ALLOW_PRIVATE_NETWORK_REQUESTS = "true";
      expect((await safeFetch(`http://127.0.0.1:${port}/`)).bodyText).toBe("ok");
      delete process.env.ALLOW_PRIVATE_NETWORK_REQUESTS;
    });
  });
});

describe("redaction", () => {
  it("masks sensitive keys and known secrets", () => {
    const out = redact({ headers: { authorization: "Bearer abc" }, note: "token is s3cr3t-value", nested: [{ password: "x" }] }, ["s3cr3t-value"]);
    expect(out).toEqual({ headers: { authorization: "[REDACTED]" }, note: "token is [REDACTED]", nested: [{ password: "[REDACTED]" }] });
  });
});

describe("SQL builder", () => {
  it("parameterizes values and validates identifiers", () => {
    const s = buildStatement("postgres", "update", { table: "public.users", columns: { name: "x'); DROP TABLE users;--" }, where: [{ column: "id", operator: "=", value: 5 }], returning: true });
    expect(s.sql).toBe('UPDATE "public"."users" SET "name" = $1 WHERE "id" = $2 RETURNING *');
    expect(s.params).toEqual(["x'); DROP TABLE users;--", 5]);
    expect(() => buildStatement("mysql", "select", { table: "users; drop table x" })).toThrow(/Invalid identifier/);
    expect(() => buildStatement("postgres", "delete", { table: "users" })).toThrow(/WHERE/);
    expect(buildStatement("oracle", "select", { table: "emp", limit: 5 }).sql).toBe('SELECT * FROM "EMP" FETCH FIRST 5 ROWS ONLY');
    expect(buildStatement("mysql", "insert", { table: "t", columns: { a: 1, b: 2 } }).sql).toBe("INSERT INTO `t` (`a`, `b`) VALUES (?, ?)");
  });
});

describe("truncateForStorage keeps the item's shape", () => {
  it("shortens huge strings but keeps nested fields like image.url", async () => {
    const { truncateForStorage } = await import("@ominiflow/shared");
    const item = { triggeredAt: "t", image: { url: "https://app/api/files/1?sig=x", mimeType: "image/png", size: 1375694, base64: "A".repeat(1_800_000) } };
    const r = truncateForStorage(item, 256 * 1024) as any;
    expect(r.image.url).toBe("https://app/api/files/1?sig=x");
    expect(r.image.size).toBe(1375694);
    expect(r.image.base64).toMatch(/not stored\]$/);
    expect(r.__truncated).toBe(true);
    expect(JSON.stringify(r).length).toBeLessThan(256 * 1024);
    const small = { a: 1 };
    expect(truncateForStorage(small, 1024)).toBe(small);
  });
});
