import { chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";
import { dirname } from "node:path";

const KEY_ENV = "DB_CONNECTION_KEY";
const KEY_BYTES = 32;

/**
 * Load the AES key from the environment, or create a local key file on first
 * use. The file is 0600 so backups of `data/` keep working without exposing it.
 */
export function loadOrCreateKey(keyFile: string): Buffer {
  const fromEnv = process.env[KEY_ENV];
  if (fromEnv) return parseKey(fromEnv, `环境变量 ${KEY_ENV}`);

  if (existsSync(keyFile)) {
    return parseKey(readFileSync(keyFile, "utf-8").trim(), keyFile);
  }

  const key = randomBytes(KEY_BYTES);
  mkdirSync(dirname(keyFile), { recursive: true });
  writeFileSync(keyFile, key.toString("base64"), { mode: 0o600 });
  chmodSync(keyFile, 0o600);
  return key;
}

function parseKey(value: string, source: string): Buffer {
  const key = Buffer.from(value, "base64");
  if (key.length !== KEY_BYTES) {
    throw new Error(`${source} 必须是 32 字节 base64 密钥`);
  }
  return key;
}

/** Format: v1:<iv_b64>:<tag_b64>:<ciphertext_b64>. */
export function encryptSecret(plain: string, key: Buffer): string {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", key, iv);
  const data = Buffer.concat([cipher.update(plain, "utf8"), cipher.final()]);
  return `v1:${iv.toString("base64")}:${cipher.getAuthTag().toString("base64")}:${data.toString("base64")}`;
}

export function decryptSecret(payload: string, key: Buffer): string {
  const [version, iv, tag, data] = payload.split(":");
  if (version !== "v1" || !iv || !tag || !data) {
    throw new Error("连接密码密文格式不正确");
  }
  const decipher = createDecipheriv("aes-256-gcm", key, Buffer.from(iv, "base64"));
  decipher.setAuthTag(Buffer.from(tag, "base64"));
  return Buffer.concat([decipher.update(Buffer.from(data, "base64")), decipher.final()]).toString("utf8");
}
