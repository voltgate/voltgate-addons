import { describe, expect, it } from "vitest";
import { commandsFor, portLine } from "../src/commands.js";

describe("commandsFor", () => {
  it("nennt für das Paket auch evcc-addons", () => {
    expect(commandsFor("package")).toEqual({
      backup: "sudo cp /etc/evcc.yaml ~/evcc.yaml.bak",
      stop: "sudo systemctl disable --now evcc",
      start: "sudo systemctl enable --now evcc",
      remove: "sudo apt remove evcc",
      stopAddons: "sudo systemctl disable --now evcc-addons",
      startAddons: "sudo systemctl enable --now evcc-addons",
    });
  });

  it("schaltet bei Docker auch den Neustart des Containers ab und wieder an", () => {
    expect(commandsFor("docker")).toEqual({
      backup: "docker cp evcc:/etc/evcc.yaml ./evcc.yaml.bak",
      stop: "docker update --restart=no evcc && docker stop evcc",
      start: "docker update --restart=unless-stopped evcc && docker start evcc",
      remove: "docker rm evcc",
      stopAddons: null,
      startAddons: null,
    });
  });

  it("hat für Home Assistant keine Befehle", () => {
    expect(commandsFor("homeassistant")).toBeNull();
  });

  it("schreibt die Zeile für den Port", () => {
    expect(portLine(80)).toBe('"port": 80');
  });
});
