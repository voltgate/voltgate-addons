// SML-Rahmen für den Bridge-Fake erzeugen: GetListResponse mit 1.8.0, 2.8.0 und 16.7.0,
// TL-kodiert, mit Escape-Sequenzen und CRC16/X.25 (unabhängig vom Parser geschrieben)
const obis = (hex: string) => octets(Uint8Array.from(hex.match(/../g)!, (b) => parseInt(b, 16)));

function tl(type: number, length: number): number[] {
  if (length > 15) throw new Error("test encoder: long fields not needed");
  return [(type << 4) | length];
}

function octets(bytes: Uint8Array): number[] {
  return [...tl(0, bytes.length + 1), ...bytes];
}

function list(items: number[][]): number[] {
  return [...tl(7, items.length), ...items.flat()];
}

function unsigned(value: number, size = 1): number[] {
  const bytes = Array.from({ length: size }, (_, i) => (value >> (8 * (size - 1 - i))) & 0xff);
  return [...tl(6, size + 1), ...bytes];
}

function signed(value: bigint, size: number): number[] {
  const raw = BigInt.asUintN(size * 8, value);
  const bytes = Array.from({ length: size }, (_, i) =>
    Number((raw >> BigInt(8 * (size - 1 - i))) & 0xffn),
  );
  return [...tl(5, size + 1), ...bytes];
}

const EMPTY = [0x01];

function entry(code: string, unit: number, scaler: number, value: bigint): number[] {
  return list([
    obis(code),
    EMPTY,
    EMPTY,
    unsigned(unit),
    signed(BigInt(scaler), 1),
    signed(value, 8),
    EMPTY,
  ]);
}

function crc16(data: number[]): number {
  let crc = 0xffff;
  for (const byte of data) {
    crc ^= byte;
    for (let i = 0; i < 8; i++) crc = crc & 1 ? (crc >>> 1) ^ 0x8408 : crc >>> 1;
  }
  return crc ^ 0xffff;
}

export interface MeterValues {
  /** Wh */
  energyImport: number;
  /** Wh */
  energyExport: number;
  /** W, positiv = Bezug; ohne Wert fehlt der Eintrag 16.7.0 */
  power?: number;
}

/**
 * Ein Rahmen mit einer GetListResponse (Werte in 0,1 Wh bzw. 0,01 W); `transaction` = Transaktions-ID,
 * die ein echter Zähler mit jedem Telegramm hochzählt
 */
export function smlFrame(values: MeterValues, transaction = 7): Uint8Array {
  const entries = list([
    entry("0100010800ff", 30, -1, BigInt(Math.round(values.energyImport * 10))),
    entry("0100020800ff", 30, -1, BigInt(Math.round(values.energyExport * 10))),
    ...(values.power === undefined
      ? []
      : [entry("0100100700ff", 27, -2, BigInt(Math.round(values.power * 100)))]),
  ]);
  const body = list([
    EMPTY,
    octets(new Uint8Array([1, 2, 3])),
    EMPTY,
    EMPTY,
    entries,
    EMPTY,
    EMPTY,
  ]);
  const message = list([
    octets(new Uint8Array([transaction & 0xff])),
    unsigned(0),
    unsigned(0),
    list([unsigned(0x0701, 2), body]),
    unsigned(0, 2),
    [0x00],
  ]);
  const padding = (4 - (message.length % 4)) % 4;
  const head = [0x1b, 0x1b, 0x1b, 0x1b, 1, 1, 1, 1, ...message, ...Array<number>(padding).fill(0)];
  const frame = [...head, 0x1b, 0x1b, 0x1b, 0x1b, 0x1a, padding];
  const crc = crc16(frame);
  return Uint8Array.from([...frame, crc & 0xff, crc >> 8]);
}
