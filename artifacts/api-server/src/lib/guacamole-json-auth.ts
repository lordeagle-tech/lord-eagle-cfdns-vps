import { createCipheriv, createHmac } from "node:crypto";

type RdpConnection = {
  name: string;
  host: string;
  port: number;
  username?: string | null;
  password?: string | null;
};

function splitDomain(username: string | null | undefined): { username?: string; domain?: string } {
  if (!username) return {};
  const separator = username.indexOf("\\");
  if (separator > 0) return { domain: username.slice(0, separator), username: username.slice(separator + 1) };
  return { username };
}

export function createGuacamoleAuthData(
  connection: RdpConnection,
  ownerId: number,
  secretHex: string,
  now = Date.now(),
): string {
  if (!/^[\da-f]{32}$/i.test(secretHex)) {
    throw new Error("GUACAMOLE_JSON_SECRET_KEY must be 32 hexadecimal characters.");
  }

  const key = Buffer.from(secretHex, "hex");
  const credentials = splitDomain(connection.username);
  const parameters: Record<string, string> = {
    hostname: connection.host,
    port: String(connection.port),
    security: "nla",
    // Self-signed certificates are common on standalone Windows servers.
    "ignore-cert": "true",
    "enable-drive": "false",
    "enable-printing": "false",
    "enable-audio": "false",
    "enable-wallpaper": "false",
    "enable-theming": "false",
    "enable-font-smoothing": "true",
    "color-depth": "24",
  };
  if (credentials.username) parameters.username = credentials.username;
  if (credentials.domain) parameters.domain = credentials.domain;
  if (connection.password) parameters.password = connection.password;

  const json = Buffer.from(JSON.stringify({
    username: `cfdns-${ownerId}`,
    expires: now + 10 * 60_000,
    singleUse: true,
    connections: {
      [connection.name]: {
        protocol: "rdp",
        parameters,
      },
    },
  }), "utf8");
  const signature = createHmac("sha256", key).update(json).digest();
  const cipher = createCipheriv("aes-128-cbc", key, Buffer.alloc(16));
  const encrypted = Buffer.concat([cipher.update(Buffer.concat([signature, json])), cipher.final()]);

  return encrypted.toString("base64");
}
