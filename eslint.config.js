// ESLint nach den Konventionen von voltgate: typgeprüft, kein console.*, Funktionen ≤ 20 Zeilen,
// Zeit und Timer im Addon nur über ctx.clock (die Core-Uhr läuft im Simulator auch im Zeitraffer)
import js from "@eslint/js";
import globals from "globals";
import tseslint from "typescript-eslint";

const clockRules = {
  "no-restricted-globals": [
    "error",
    { name: "setTimeout", message: "Timer über ctx.clock" },
    { name: "setInterval", message: "Timer über ctx.clock" },
  ],
  "no-restricted-properties": [
    "error",
    { object: "Date", property: "now", message: "Zeit über ctx.clock.now()" },
    { object: "globalThis", property: "setTimeout", message: "Timer über ctx.clock" },
    { object: "globalThis", property: "setInterval", message: "Timer über ctx.clock" },
  ],
  "no-restricted-syntax": [
    "error",
    {
      selector: "NewExpression[callee.name='Date'][arguments.length=0]",
      message: "Zeit über ctx.clock.now()",
    },
    // Methoden von `Date` in der Zeitzone des Prozesses, nicht in der des Hauses
    {
      selector:
        "CallExpression[callee.property.name=/^(get|set)(Hours|Minutes|Seconds|Date|Day|Month|FullYear)$/]",
      message:
        "Tage und Uhrzeiten mit dayOf, atLocalTime oder timeOfDay in der Zeitzone des Hauses",
    },
  ],
};

export default tseslint.config(
  {
    ignores: [
      "**/dist/**",
      "**/release/**",
      "**/node_modules/**",
      "vendor/**",
      "test-results/**",
      "playwright-report/**",
    ],
  },
  js.configs.recommended,
  ...tseslint.configs.recommendedTypeChecked,
  {
    languageOptions: {
      parserOptions: {
        projectService: { allowDefaultProject: ["vitest.config.ts"] },
        tsconfigRootDir: import.meta.dirname,
      },
    },
    rules: {
      "no-console": "error",
      "@typescript-eslint/no-unused-vars": ["error", { argsIgnorePattern: "^_" }],
    },
  },
  {
    // Tests lesen JSON-Antworten ohne Typ (`response.json()` ist any); Fakes erfüllen async-Schnittstellen
    files: ["**/test/**/*.ts", "e2e/**/*.ts"],
    rules: {
      "@typescript-eslint/require-await": "off",
      "@typescript-eslint/no-unsafe-assignment": "off",
      "@typescript-eslint/no-unsafe-member-access": "off",
      "@typescript-eslint/no-unsafe-call": "off",
      "@typescript-eslint/no-unsafe-return": "off",
      "@typescript-eslint/no-unsafe-argument": "off",
    },
  },
  {
    // Skripte sind reines JavaScript ohne Typprüfung
    files: ["**/*.js", "**/*.mjs"],
    extends: [tseslint.configs.disableTypeChecked],
    languageOptions: { globals: { ...globals.node } },
  },
  {
    // Funktionen höchstens 20 Zeilen; Tests und Test-Infrastruktur ausgenommen
    files: ["addons/*/src/**/*.ts", "scripts/**/*.mjs"],
    rules: {
      "max-lines-per-function": ["error", { max: 20, skipBlankLines: true, skipComments: true }],
    },
  },
  {
    files: ["addons/*/src/**/*.ts"],
    rules: clockRules,
  },
  {
    // Lit bindet Event-Listener in Templates (`@click=${this.onClick}`) an das Element
    files: ["addons/*/src/views/**/*.ts"],
    rules: { "@typescript-eslint/unbound-method": "off" },
  },
);
