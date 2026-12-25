// SML (Smart Message Language, BSI TR-03109-1) aus der Tibber-Pulse-Bridge: Transportrahmen
// `1b1b1b1b 01010101 … 1b1b1b1b 1a <Füllbytes> <CRC>` mit CRC16/X.25 (niederwertiges Byte zuerst),
// darin TL-kodierte Listen. Gelesen werden die OBIS-Werte 1.8.0, 2.8.0 und 16.7.0
const ESCAPE = [0x1b, 0x1b, 0x1b, 0x1b];
const START = [...ESCAPE, 0x01, 0x01, 0x01, 0x01];
const END_MARK = 0x1a;

/** OBIS-Kennzahlen als Hex (Medium 1 = Strom, Kanal 0, Vorwerte 255) */
export const OBIS = {
  energyImport: "0100010800ff",
  energyExport: "0100020800ff",
  power: "0100100700ff",
} as const;

/** Einheiten nach DLMS: 27 = W, 30 = Wh */
const UNIT_W = 27;
const UNIT_WH = 30;

export interface SmlReading {
  /** Bezug gesamt in Wh (1.8.0) */
  energyImport: number | null;
  /** Einspeisung gesamt in Wh (2.8.0) */
  energyExport: number | null;
  /** Wirkleistung in W (16.7.0), positiv = Bezug */
  power: number | null;
}

export interface SmlFrames {
  /** Nutzdaten gültiger Rahmen (ohne Escape-Sequenzen und Füllbytes) */
  frames: Uint8Array[];
  /** Rahmen mit falscher CRC (verworfen) */
  crcErrors: number;
}

export function crc16X25(data: Uint8Array): number {
  let crc = 0xffff;
  for (const byte of data) {
    crc ^= byte;
    for (let bit = 0; bit < 8; bit++) crc = crc & 1 ? (crc >>> 1) ^ 0x8408 : crc >>> 1;
  }
  return crc ^ 0xffff;
}

/** Sucht alle vollständigen Rahmen und prüft ihre CRC */
export function extractFrames(data: Uint8Array): SmlFrames {
  const result: SmlFrames = { frames: [], crcErrors: 0 };
  let start = indexOf(data, START, 0);
  while (start >= 0) {
    const frame = readFrame(data, start);
    if (!frame) break;
    if (frame.valid) result.frames.push(frame.payload);
    else result.crcErrors++;
    start = indexOf(data, START, frame.next);
  }
  return result;
}

/** Ein Rahmen ab `start`; `null`, wenn sein Ende fehlt */
function readFrame(data: Uint8Array, start: number) {
  const payload: number[] = [];
  let i = start + START.length;
  while (i + 8 <= data.length) {
    if (!matches(data, ESCAPE, i)) {
      payload.push(data[i++]);
      continue;
    }
    if (matches(data, ESCAPE, i + 4)) {
      payload.push(...ESCAPE);
      i += 8;
      continue;
    }
    // Andere Escape-Sequenz (z. B. ein neuer Rahmen): dieser ist unvollständig
    if (data[i + 4] !== END_MARK) return { valid: false, payload: new Uint8Array(), next: i };
    return finishFrame(data, start, i, payload);
  }
  return null;
}

function finishFrame(data: Uint8Array, start: number, end: number, payload: number[]) {
  const padding = data[end + 5];
  const expected = data[end + 6] | (data[end + 7] << 8);
  const valid = crc16X25(data.subarray(start, end + 6)) === expected && padding <= 3;
  const body = new Uint8Array(payload.slice(0, payload.length - padding));
  return { valid, payload: body, next: end + 8 };
}

function matches(data: Uint8Array, pattern: readonly number[], at: number): boolean {
  return pattern.every((byte, offset) => data[at + offset] === byte);
}

function indexOf(data: Uint8Array, pattern: readonly number[], from: number): number {
  for (let i = from; i + pattern.length <= data.length; i++)
    if (matches(data, pattern, i)) return i;
  return -1;
}

/** Wert eines TL-Felds: Bytes (Octet-String), Zahl, Wahrheitswert, Liste oder leer */
export type SmlValue = Uint8Array | number | bigint | boolean | SmlValue[] | null;

/** Liest alle SML-Nachrichten eines Rahmens als verschachtelte Listen */
export function parseMessages(payload: Uint8Array): SmlValue[] {
  const reader = new TlReader(payload);
  const messages: SmlValue[] = [];
  while (reader.remaining > 0) {
    const value = reader.next();
    if (value !== null) messages.push(value);
  }
  return messages;
}

class TlReader {
  private pos = 0;

  constructor(private readonly data: Uint8Array) {}

  get remaining(): number {
    return this.data.length - this.pos;
  }

  next(): SmlValue {
    const { type, length, header } = this.readTl();
    if (type === 0x7) return Array.from({ length }, () => this.next());
    if (length === 0 && header === 1) return null; // 0x00: Ende einer Nachricht
    const bytes = this.take(length - header);
    if (type === 0x0) return bytes.length === 0 ? null : bytes;
    if (type === 0x4) return bytes[0] !== 0;
    if (type === 0x5 || type === 0x6) return integer(bytes, type === 0x5);
    throw new Error(`SML: unknown TL type ${type} at ${this.pos}`);
  }

  /** TL-Feld: Bit 7 = weiteres TL-Byte folgt, Bits 4–6 = Typ, Bits 0–3 = Länge */
  private readTl(): { type: number; length: number; header: number } {
    let byte = this.take(1)[0];
    const type = (byte >> 4) & 0x7;
    let length = byte & 0x0f;
    let header = 1;
    while (byte & 0x80) {
      byte = this.take(1)[0]!;
      length = (length << 4) | (byte & 0x0f);
      header++;
    }
    return { type, length, header };
  }

  private take(count: number): Uint8Array {
    if (count < 0 || this.pos + count > this.data.length) throw new Error("SML: truncated field");
    const bytes = this.data.subarray(this.pos, this.pos + count);
    this.pos += count;
    return bytes;
  }
}

/** Ganzzahl in Big-Endian, `signed` im Zweierkomplement */
function integer(bytes: Uint8Array, signed: boolean): number | bigint {
  let value = 0n;
  for (const byte of bytes) value = (value << 8n) | BigInt(byte);
  if (signed && bytes.length > 0 && bytes[0] & 0x80) value -= 1n << BigInt(bytes.length * 8);
  return Number.isSafeInteger(Number(value)) ? Number(value) : value;
}

/** Listeneintrag (SML_ListEntry): objName, status, valTime, unit, scaler, value, signature */
interface ListEntry {
  obis: string;
  unit: number | null;
  value: number;
}

/** Sucht in allen Nachrichten Listeneinträge mit OBIS-Kennzahl und skaliertem Wert */
export function listEntries(messages: SmlValue[]): ListEntry[] {
  const entries: ListEntry[] = [];
  const visit = (value: SmlValue) => {
    if (!Array.isArray(value)) return;
    const entry = asListEntry(value);
    if (entry) entries.push(entry);
    else value.forEach(visit);
  };
  messages.forEach(visit);
  return entries;
}

function asListEntry(list: SmlValue[]): ListEntry | null {
  const [name, , , unit, scaler, value] = list;
  if (list.length !== 7 || !(name instanceof Uint8Array) || name.length !== 6) return null;
  if (typeof value !== "number" && typeof value !== "bigint") return null;
  const power = typeof scaler === "number" ? scaler : 0;
  // Durch 10^n teilen statt mit 10^-n malnehmen: 132329 / 10 ergibt genau 13232.9
  const scaled = power < 0 ? Number(value) / 10 ** -power : Number(value) * 10 ** power;
  return {
    obis: Array.from(name, (byte) => byte.toString(16).padStart(2, "0")).join(""),
    unit: typeof unit === "number" ? unit : null,
    value: scaled,
  };
}

/** Kein gültiger Rahmen: Telegramm unvollständig (`crcErrors` 0) oder nur Rahmen mit falscher CRC */
export class NoSmlFrameError extends Error {
  constructor(readonly crcErrors: number) {
    super(`No valid SML frame (CRC errors: ${crcErrors})`);
  }
}

/** Zählerstände und Leistung aus dem letzten gültigen Rahmen */
export function readMeter(data: Uint8Array): SmlReading & { crcErrors: number } {
  const { frames, crcErrors } = extractFrames(data);
  const last = frames.at(-1);
  if (!last) throw new NoSmlFrameError(crcErrors);
  const entries = listEntries(parseMessages(last));
  const find = (obis: string, unit: number) =>
    entries.find((entry) => entry.obis === obis && (entry.unit === null || entry.unit === unit))
      ?.value ?? null;
  return {
    energyImport: find(OBIS.energyImport, UNIT_WH),
    energyExport: find(OBIS.energyExport, UNIT_WH),
    power: find(OBIS.power, UNIT_W),
    crcErrors,
  };
}
