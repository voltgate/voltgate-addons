// Playwright-Fixture: jeder Test bekommt einen frischen Core mit den Addons aus `setup`
// (`test.use({ setup: { addon: "shelly", … } })`); das Core-Log hängt bei einem Fehler am Bericht
import { test as base } from "@playwright/test";
import {
  startVoltgateWithAddon,
  type StartedVoltgate,
  type VoltgateTestSettings,
} from "@voltgate/sdk/testing/playwright";
import { resolve } from "node:path";

export const ADDONS_DIR = resolve(import.meta.dirname, "../../addons");

export interface Setup extends VoltgateTestSettings {
  /** Addon unter Test (Ordner unter addons/) */
  addon: string;
  /** Weitere Addons aus addons/, vorher installiert und aktiviert */
  others?: string[];
  /** Standardanlage des Simulators; Standard false (der Test legt seine Anlage selbst an) */
  simulator?: boolean;
}

const dirOf = (id: string) => resolve(ADDONS_DIR, id);

export const test = base.extend<{ setup: Setup; voltgate: StartedVoltgate }>({
  setup: [{ addon: "" }, { option: true }],
  voltgate: async ({ setup }, use, testInfo) => {
    const { addon, others = [], simulator = false, ...settings } = setup;
    const logs: string[] = [];
    const voltgate = await startVoltgateWithAddon({
      ...settings,
      ...{ addonDir: dirOf(addon), addonDirs: others.map(dirOf), simulator },
      onLine: (line) => logs.push(line),
    });
    await use(voltgate);
    await voltgate.stop();
    if (testInfo.status !== testInfo.expectedStatus) {
      await testInfo.attach("core.log", { body: logs.join("\n"), contentType: "text/plain" });
    }
  },
});

export { expect } from "@playwright/test";

/** Regeltakt wie im Paket (10 s Core-Zeit); `voltgate-addon dev` stellt 2 s ein, zu schnell im Zeitraffer */
export const CONTROL = { dryRun: false, cycleInterval: 10 };
