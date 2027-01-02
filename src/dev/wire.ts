import { writeSync } from "node:fs";

const FRAME_HEADER_BYTES = 9;
const FRAME_KIND_OFFSET = 4;
const FRAME_LENGTH_OFFSET = 5;

interface ReadonlyBytes {
  readonly length: number;
  readonly [index: number]: number;
}

interface WireFrame {
  readonly channel: number;
  readonly kind: number;
  readonly payload: Uint8Array;
}

function toUint8Array(bytes: ReadonlyBytes): Uint8Array {
  const out = new Uint8Array(bytes.length);
  for (let idx = 0; idx < bytes.length; idx += 1) {
    out[idx] = bytes[idx] ?? 0;
  }
  return out;
}

function encodeFrame(
  channel: number,
  kind: number,
  payload: ReadonlyBytes,
): Uint8Array {
  const frame = new Uint8Array(FRAME_HEADER_BYTES + payload.length);
  const view = new DataView(frame.buffer);
  view.setUint32(0, channel, true);
  frame[FRAME_KIND_OFFSET] = kind;
  view.setUint32(FRAME_LENGTH_OFFSET, payload.length, true);
  for (let idx = 0; idx < payload.length; idx += 1) {
    frame[FRAME_HEADER_BYTES + idx] = payload[idx] ?? 0;
  }
  return frame;
}

function decodeFrames(input: ReadonlyBytes): {
  readonly frames: readonly WireFrame[];
  readonly remaining: Uint8Array;
} {
  const bytes = toUint8Array(input);
  const frames: WireFrame[] = [];
  let offset = 0;
  while (bytes.length - offset >= FRAME_HEADER_BYTES) {
    const view = new DataView(
      bytes.buffer,
      bytes.byteOffset + offset,
      FRAME_HEADER_BYTES,
    );
    const channel = view.getUint32(0, true);
    const kind = bytes[offset + FRAME_KIND_OFFSET] ?? 0;
    const length = view.getUint32(FRAME_LENGTH_OFFSET, true);
    if (bytes.length - offset < FRAME_HEADER_BYTES + length) {
      break;
    }
    const payload = bytes.slice(
      offset + FRAME_HEADER_BYTES,
      offset + FRAME_HEADER_BYTES + length,
    );
    frames.push({ channel, kind, payload });
    offset += FRAME_HEADER_BYTES + length;
  }
  return { frames, remaining: bytes.slice(offset) };
}

function concatBytes(left: ReadonlyBytes, right: ReadonlyBytes): Uint8Array {
  const merged = new Uint8Array(left.length + right.length);
  for (let idx = 0; idx < left.length; idx += 1) {
    merged[idx] = left[idx] ?? 0;
  }
  for (let idx = 0; idx < right.length; idx += 1) {
    merged[left.length + idx] = right[idx] ?? 0;
  }
  return merged;
}

function writeAllSync(fd: number, data: ReadonlyBytes): void {
  const bytes = toUint8Array(data);
  let written = 0;
  while (written < bytes.length) {
    written += writeSync(fd, bytes, written, bytes.length - written);
  }
}

export type { ReadonlyBytes, WireFrame };
export { concatBytes, decodeFrames, encodeFrame, writeAllSync };
