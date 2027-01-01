// Befehle für das Gerät, auf dem evcc läuft, je Installationsart; `null`: dort geht es ohne Befehl.
// Dazu die Zeilen für voltgate selbst (Port und Neustart).
import type { Install } from "./types.js";

export interface EvccCommands {
  /** Konfiguration (YAML) sichern */
  backup: string;
  stop: string;
  start: string;
  remove: string;
  /** Nur beim Paket: evcc-addons, falls installiert */
  stopAddons: string | null;
  startAddons: string | null;
}

const PACKAGE: EvccCommands = {
  backup: "sudo cp /etc/evcc.yaml ~/evcc.yaml.bak",
  stop: "sudo systemctl disable --now evcc",
  start: "sudo systemctl enable --now evcc",
  remove: "sudo apt remove evcc",
  stopAddons: "sudo systemctl disable --now evcc-addons",
  startAddons: "sudo systemctl enable --now evcc-addons",
};

/** `--restart`: Sonst startet Docker den Container nach einem Neustart des Geräts wieder */
const DOCKER: EvccCommands = {
  backup: "docker cp evcc:/etc/evcc.yaml ./evcc.yaml.bak",
  stop: "docker update --restart=no evcc && docker stop evcc",
  start: "docker update --restart=unless-stopped evcc && docker start evcc",
  remove: "docker rm evcc",
  stopAddons: null,
  startAddons: null,
};

/** Home Assistant hat keine Befehle, dort führt ein Text durch die Oberfläche */
export function commandsFor(install: Install): EvccCommands | null {
  return { package: PACKAGE, docker: DOCKER, homeassistant: null }[install];
}

/** Zeile für /etc/voltgate/config.json */
export const portLine = (port: number): string => `"port": ${port}`;
export const RESTART_COMMAND = "sudo systemctl restart voltgate";
