import type { DbErrorCode } from "./types.ts";

/** Driver errors sometimes echo the login; strip the password and extra lines. */
export function sanitizeDbError(error: unknown, password: string): string {
  let message = error instanceof Error ? error.message : String(error);
  // Avoid mangling driver text when the account uses a very short password.
  if (password.length >= 4) message = message.split(password).join("***");
  message = message.replace(/password\s*=\s*[^;,\s]+/gi, "password=***");
  return message.split("\n")[0].trim().slice(0, 300) || "数据库操作失败";
}

export function classifyDbError(error: unknown): DbErrorCode {
  const message = error instanceof Error ? error.message : String(error);
  if (/timeout|timed out|ETIMEOUT|DPI-1067|ORA-01013|NJS-040/i.test(message)) return "TIMEOUT";
  return "DB_ERROR";
}
