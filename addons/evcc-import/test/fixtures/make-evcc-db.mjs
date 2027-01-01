#!/usr/bin/env node
// Erzeugt test/fixtures/evcc.db: kleine Datenbank im Schema von evcc 0.321.0, abgeleitet aus den
// GORM-Modellen (core/session/session.go, core/metrics/db.go, core/metrics/daily.go). Spalten und
// Tabellennamen wie GORM sie anlegt; Zeiten wie der Treiber modernc.org/sqlite (Text mit Zone).
// Aufruf: node test/fixtures/make-evcc-db.mjs [ziel]
import { rmSync } from "node:fs";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";

export const SCHEMA = `
CREATE TABLE \`sessions\` (\`id\` integer PRIMARY KEY AUTOINCREMENT,\`created\` datetime,\`finished\` datetime,
  \`loadpoint\` text,\`identifier\` text,\`vehicle\` text,\`odometer\` real,\`meter_start_kwh\` real,
  \`meter_end_kwh\` real,\`charged_kwh\` real,\`charge_duration\` integer,\`soc_start\` real,\`soc_end\` real,
  \`added_range\` real,\`solar_percentage\` real,\`price\` real,\`price_per_kwh\` real,\`co2_per_kwh\` real,
  \`reference_price_per_kwh\` real,\`reference_co2_per_kwh\` real);
CREATE TABLE \`entities\` (\`id\` integer PRIMARY KEY AUTOINCREMENT,\`group\` text,\`name\` text,\`title\` text,
  \`is_temp\` numeric,\`energy_meter\` real,\`return_energy_meter\` real);
CREATE UNIQUE INDEX \`entities_group_name\` ON \`entities\`(\`group\`,\`name\`);
CREATE TABLE \`meters\` (\`meter\` integer,\`ts\` integer,\`energy\` numeric,\`return_energy\` numeric,
  \`soc_temp\` numeric,\`recovered\` numeric,PRIMARY KEY (\`meter\`,\`ts\`),
  CONSTRAINT \`fk_meters_entity\` FOREIGN KEY (\`meter\`) REFERENCES \`entities\`(\`id\`)) WITHOUT ROWID;
CREATE TABLE \`meters_daily\` (\`day\` integer,\`meter\` integer,\`energy\` real,\`return_energy\` real,
  \`cost\` real,\`priced_energy\` real,\`return_cost\` real,\`priced_return_energy\` real,
  PRIMARY KEY (\`day\`,\`meter\`));
CREATE TABLE \`meters_flows_daily\` (\`day\` integer,\`data\` text,\`version\` integer NOT NULL DEFAULT 0,
  PRIMARY KEY (\`day\`));
`;

/** Gruppe, Name, Titel wie in core/site.go (Home mit Id 1) */
const ENTITIES = [
  ["home", "home", "home"],
  ["grid", "grid", "grid"],
  ["pv", "pv1", "Dach Süd"],
  ["pv", "pv2", "Garage Dach"],
  ["battery", "battery1", "Speicher"],
  ["loadpoint", "lp1", "Garage"],
  ["consumer", "heater", "Heizstab"],
  ["forecast", "forecast", "forecast"],
  ["temperature", "temperature", "temperature"],
];

/** 2026-03-01 und 2026-03-02, 00:00 in Europe/Berlin (UTC+1) [s] */
export const DAYS = [1772319600, 1772406000];
/** Je Tag 8 Slots ab 10:00 Ortszeit */
const SLOTS = 8;
const SLOT_S = 900;
const TEN = 10 * 3600;

/** kWh je Slot: [energy, return_energy] nach Entity-Id */
const SLOT_ENERGY = {
  1: [0.4, 0],
  2: [0.05, 0.3],
  3: [0.5, 0],
  4: [0.25, 0],
  5: [0.1, 0.2],
  6: [0.75, 0],
  7: [0.5, 0],
};

const SESSIONS = [
  // Garage: abgeschlossen mit Preis; offen beendet (finished = Nullzeit, Dauer 2 h in ns)
  [
    "2026-03-01 10:05:12.123456789+01:00",
    "2026-03-01 12:00:00+01:00",
    "Garage",
    6.0,
    6_300e9,
    60,
    1.2,
  ],
  ["2026-03-02 09:30:00+01:00", "0001-01-01 00:00:00+00:00", "Garage", 11.0, 7_200e9, 25.5, null],
  // Carport: Ladepunkt ohne Metrik-Entity
  ["2026-03-02 18:00:00+01:00", "2026-03-02 19:30:00+01:00", "Carport", 4.5, 5_400e9, null, 1.35],
  // Garage: lief bei der Sicherung noch, wird nicht übernommen
  ["2026-03-02 20:00:00+01:00", null, "Garage", 3.0, 1_800e9, 0, null],
];

function insertEntities(db) {
  const statement = db.prepare("INSERT INTO entities (`group`, name, title) VALUES (?, ?, ?)");
  for (const entity of ENTITIES) statement.run(...entity);
}

function insertMeters(db) {
  const slot = db.prepare(
    "INSERT INTO meters (meter, ts, energy, return_energy) VALUES (?, ?, ?, ?)",
  );
  const daily = db.prepare(
    "INSERT INTO meters_daily (day, meter, energy, return_energy, cost) VALUES (?, ?, ?, ?, ?)",
  );
  for (const day of DAYS) {
    for (const [meter, [energy, ret]] of Object.entries(SLOT_ENERGY)) {
      for (let i = 0; i < SLOTS; i++) slot.run(Number(meter), day + TEN + i * SLOT_S, energy, ret);
      const cost = meter === "2" ? round(energy * SLOTS * 0.3) : null;
      daily.run(day, Number(meter), round(energy * SLOTS), round(ret * SLOTS), cost);
    }
  }
}

function insertSessions(db) {
  const statement = db.prepare(
    `INSERT INTO sessions (created, finished, loadpoint, charged_kwh, charge_duration,
      solar_percentage, price, price_per_kwh) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
  );
  for (const [created, finished, loadpoint, kwh, ns, solar, price] of SESSIONS) {
    statement.run(created, finished, loadpoint, kwh, ns, solar, price, price && price / kwh);
  }
}

const round = (value) => Math.round(value * 1000) / 1000;

export function makeEvccDb(file) {
  rmSync(file, { force: true });
  const db = new DatabaseSync(file);
  try {
    db.exec(SCHEMA);
    insertEntities(db);
    insertMeters(db);
    insertSessions(db);
  } finally {
    db.close();
  }
}

if (import.meta.main) makeEvccDb(process.argv[2] ?? join(import.meta.dirname, "evcc.db"));
