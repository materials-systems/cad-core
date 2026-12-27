/** serde-wasm-bindgen may return Maps instead of plain objects. */

export function asRecord(value: unknown): Record<string, unknown> {
  if (value instanceof Map) {
    return Object.fromEntries(value) as Record<string, unknown>;
  }
  if (value && typeof value === "object") {
    return value as Record<string, unknown>;
  }
  throw new Error(`expected object, got ${typeof value}`);
}

export function listOf(value: unknown): unknown[] {
  if (Array.isArray(value)) return value;
  if (value instanceof Map) return [...value.values()];
  return [];
}

export function entityId(value: unknown): string {
  if (typeof value === "string") return value;
  if (value && typeof value === "object") {
    const rec = asRecord(value);
    if (typeof rec[0] === "string") return rec[0];
  }
  return String(value);
}

export function asString(value: unknown, fallback = ""): string {
  return typeof value === "string" ? value : fallback;
}

export function asNumber(value: unknown, fallback = 0): number {
  if (typeof value === "number" && Number.isFinite(value)) return value;
  if (typeof value === "string") {
    const n = Number(value);
    if (Number.isFinite(n)) return n;
  }
  return fallback;
}

function numericView(value: ArrayBufferView): ArrayLike<number> {
  return value as unknown as ArrayLike<number>;
}

export function asFloat32Array(value: unknown): Float32Array {
  if (value instanceof Float32Array) return value;
  if (value instanceof Float64Array) return new Float32Array(value);
  if (ArrayBuffer.isView(value) && !(value instanceof DataView)) {
    return new Float32Array(
      Array.from(numericView(value), (n) => Number(n)),
    );
  }
  if (Array.isArray(value)) {
    return new Float32Array(value.map((n) => asNumber(n)));
  }
  return new Float32Array();
}

export function asUint32Array(value: unknown): Uint32Array {
  if (value instanceof Uint32Array) return value;
  if (ArrayBuffer.isView(value) && !(value instanceof DataView)) {
    return new Uint32Array(
      Array.from(numericView(value), (n) => asNumber(n) >>> 0),
    );
  }
  if (Array.isArray(value)) {
    return new Uint32Array(value.map((n) => asNumber(n) >>> 0));
  }
  return new Uint32Array();
}

export function asVec3(value: unknown): [number, number, number] | null {
  if (Array.isArray(value) && value.length >= 3) {
    const x = asNumber(value[0]);
    const y = asNumber(value[1]);
    const z = asNumber(value[2]);
    if ([x, y, z].every(Number.isFinite)) return [x, y, z];
  }
  if (ArrayBuffer.isView(value) && !(value instanceof DataView)) {
    const arr = numericView(value);
    if (arr.length >= 3) {
      const x = Number(arr[0]);
      const y = Number(arr[1]);
      const z = Number(arr[2]);
      if ([x, y, z].every(Number.isFinite)) return [x, y, z];
    }
  }
  return null;
}
