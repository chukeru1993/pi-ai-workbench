export const MAX_CELL_CHARS = 2000;
export const MAX_OUTPUT_BYTES = 64 * 1024;

/** Dates -> ISO, binary -> marker, huge text -> truncated; JSON-safe values only. */
export function normalizeRow(
  row: Record<string, unknown>,
  columns: string[],
): { row: Record<string, unknown>; truncated: boolean } {
  let truncated = false;
  const normalized: Record<string, unknown> = {};
  for (const column of columns) {
    const result = normalizeCell(row[column]);
    normalized[column] = result.value;
    if (result.truncated) truncated = true;
  }
  return { row: normalized, truncated };
}

function normalizeCell(value: unknown): { value: unknown; truncated: boolean } {
  if (value === null || value === undefined) return { value: null, truncated: false };
  if (value instanceof Date) return { value: value.toISOString(), truncated: false };
  if (Buffer.isBuffer(value)) return { value: `<binary ${value.length} bytes>`, truncated: false };
  if (typeof value === "bigint") return { value: value.toString(), truncated: false };
  if (typeof value === "string") {
    if (value.length <= MAX_CELL_CHARS) return { value, truncated: false };
    return { value: `${value.slice(0, MAX_CELL_CHARS)}…`, truncated: true };
  }
  if (typeof value === "number" || typeof value === "boolean") {
    return { value, truncated: false };
  }
  try {
    const text = JSON.stringify(value);
    if (typeof text === "string") return { value: text.slice(0, MAX_CELL_CHARS), truncated: text.length > MAX_CELL_CHARS };
  } catch {
    // Fall through to String() for circular or non-serializable driver objects.
  }
  return { value: String(value).slice(0, MAX_CELL_CHARS), truncated: false };
}

/** Enforce the row cap and the total output cap (64KB serialized). */
export function limitRows(
  rows: Array<Record<string, unknown>>,
  maxRows: number,
): { rows: Array<Record<string, unknown>>; truncated: boolean } {
  const truncatedByRows = rows.length > maxRows;
  let limited = truncatedByRows ? rows.slice(0, maxRows) : rows;
  let truncatedByBytes = false;
  while (limited.length > 0 && Buffer.byteLength(JSON.stringify(limited), "utf8") > MAX_OUTPUT_BYTES) {
    limited = limited.slice(0, limited.length - 1);
    truncatedByBytes = true;
  }
  return { rows: limited, truncated: truncatedByRows || truncatedByBytes };
}
