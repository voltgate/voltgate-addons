// Vitest-Projekte für alle Addons: Worker- und Logiktests in Node, View-Tests (*.view.test.ts) in happy-dom.
// @voltgate/sdk wird von Vitest verarbeitet (wie `defineAddonTestConfig`), damit der Worker-Harness
// `src/worker.ts` samt TypeScript-Importen lädt.
import { defineConfig } from "vitest/config";

const deps = { inline: [/[\\/]@voltgate[\\/]sdk[\\/]/] };

export default defineConfig({
  test: {
    projects: [
      {
        test: {
          name: "addons",
          root: "addons",
          environment: "node",
          include: ["*/test/**/*.test.ts"],
          exclude: ["*/test/**/*.view.test.ts"],
          server: { deps },
        },
      },
      {
        test: {
          name: "views",
          root: "addons",
          environment: "happy-dom",
          include: ["*/test/**/*.view.test.ts"],
          server: { deps },
        },
      },
    ],
  },
});
