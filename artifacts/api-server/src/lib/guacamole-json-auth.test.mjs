import assert from "node:assert/strict";
import { createDecipheriv, createHmac } from "node:crypto";
import test from "node:test";
import { createGuacamoleAuthData } from "./guacamole-json-auth.ts";

test("creates a signed, encrypted, expiring RDP ticket without Windows credentials", () => {
  const secret = "0123456789abcdef0123456789abcdef";
  const data = createGuacamoleAuthData(
    { name: "test-windows", host: "203.0.113.12", port: 3389 },
    42,
    secret,
    1_000,
  );
  const decipher = createDecipheriv("aes-128-cbc", Buffer.from(secret, "hex"), Buffer.alloc(16));
  const plaintext = Buffer.concat([
    decipher.update(Buffer.from(data, "base64")),
    decipher.final(),
  ]);
  const signature = plaintext.subarray(0, 32);
  const json = plaintext.subarray(32);
  const expectedSignature = createHmac("sha256", Buffer.from(secret, "hex")).update(json).digest();
  const payload = JSON.parse(json.toString("utf8"));

  assert.deepEqual(signature, expectedSignature);
  assert.equal(payload.username, "cfdns-42");
  assert.equal(payload.expires, 601_000);
  assert.equal(payload.singleUse, true);
  assert.equal(payload.connections["test-windows"].protocol, "rdp");
  assert.equal(payload.connections["test-windows"].parameters.hostname, "203.0.113.12");
  assert.equal(payload.connections["test-windows"].parameters.port, "3389");
  assert.equal(payload.connections["test-windows"].parameters.username, undefined);
  assert.equal(payload.connections["test-windows"].parameters.password, undefined);
});

test("rejects malformed Guacamole signing keys", () => {
  assert.throws(
    () => createGuacamoleAuthData({ name: "test", host: "localhost", port: 3389 }, 42, "not-a-key"),
    /32 hexadecimal characters/,
  );
});

test("passes saved Windows credentials and accepts self-signed RDP certificates", () => {
  const secret = "0123456789abcdef0123456789abcdef";
  const data = createGuacamoleAuthData(
    { name: "test-windows", host: "203.0.113.12", port: 3389, username: "CORP\\Administrator", password: "s3cret" },
    42,
    secret,
  );
  const decipher = createDecipheriv("aes-128-cbc", Buffer.from(secret, "hex"), Buffer.alloc(16));
  const plaintext = Buffer.concat([decipher.update(Buffer.from(data, "base64")), decipher.final()]);
  const payload = JSON.parse(plaintext.subarray(32).toString("utf8"));
  const parameters = payload.connections["test-windows"].parameters;

  assert.equal(parameters.username, "Administrator");
  assert.equal(parameters.domain, "CORP");
  assert.equal(parameters.password, "s3cret");
  assert.equal(parameters["ignore-cert"], "true");
});
