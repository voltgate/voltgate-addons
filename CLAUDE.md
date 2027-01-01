# voltgate-addons

Offizielle Hersteller- und Dienst-Addons für voltgate (Core-Repo `../voltgate`, Katalog `../voltgate-catalog`).
Jedes Addon hat eigene Version, Tag `<id>-v<version>` und `addons/<id>/RELEASES.md`.
Addon-Entwicklung: `../voltgate/docs/addon-development.md`.

## Kontext-Dokumente

Verbindlich. Vor jeder Architektur-, API- oder UI-Entscheidung lesen:

- [`../voltgate/ADR.md`](../voltgate/ADR.md) – Architekturentscheidungen für alle drei Repos; hier besonders ADR-002 (Repos und Abhängigkeitsrichtung), ADR-007 (Addon-Laufzeit), ADR-009 (Capabilities), ADR-021 und ADR-033 (Fehler und Statuscodes: 422 für fachlich ungültige Eingaben, auch in eigenen Routen), ADR-026 (Versionen und Tags) und ADR-028 (Teststrategie)

## Befehle

- `npm install` – Abhängigkeiten; `@voltgate/sdk`, `@voltgate/cli`, `@voltgate/ui` als Tarballs aus `vendor/` (bis Plan 3, danach npm)
- `npm run sdk:pack` – `scripts/sdk-pack.mjs [--core ../voltgate]`: packt SDK, CLI und UI mit `../voltgate/scripts/pack-packages.mjs --only sdk,cli,ui` nach `vendor/voltgate-{sdk,cli,ui}.tgz` (feste Namen, `package.json` bleibt gleich) und installiert sie mit `npm install` (vorher `npm run build` in `../voltgate`; Tarballs und `package-lock.json` mit committen)
- `npm run build` – jedes Addon nach `addons/<id>/dist` (`voltgate-addon build`)
- `npm test` – Vitest, Projekte `addons` (Node) und `views` (`*.view.test.ts`, happy-dom); `@voltgate/sdk` wird inline verarbeitet (Worker-Harness)
- `npm run lint` – ESLint, Prettier (`--check`), `tsc -b` und `npm run validate` (Build und `voltgate-addon validate dist` je Addon, prüft auch `engines.voltgate` gegen die API-Version des SDK)
- `npm run e2e` – Build und Playwright (`e2e/`); jeder Test startet über `startVoltgateWithAddon` einen Core aus `@voltgate/cli` (`runtime/`) mit dem Addon unter Test und weiteren (`test.use({ setup: { addon, others, timeScale, startTime, mdnsFile, simulator } })` in `e2e/helpers/fixtures.ts`); Regeltakt im Zeitraffer über `CONTROL`
- `npm run pack` – `scripts/pack.mjs [--catalog ../voltgate-catalog] [--out dist/addons] [--only id,id]`: `releaseAddons` aus `@voltgate/cli` baut Addons, deren Version noch nicht im Katalog steht, und schreibt `../voltgate-catalog/addons/<id>.yaml` (URLs aus `ADDONS_REPOSITORY_URL`); Baustein von `npm run release -- addons` im Core-Repo
- Releases: im Core-Repo `npm run release -- addons <id>:<patch|minor|major> …` (Version, `RELEASES.md`, Prüfungen, ZIPs, eine Rückfrage, GitHub-Releases, Katalog, Freigabe, Index; → `../voltgate/CLAUDE.md`). Startet Claude nur auf ausdrücklichen Wunsch
- `npx voltgate-addon dev addons/<id>` – Core mit Simulator und dem Addon, Hot-Reload

## Struktur

- `addons/<id>/` – `voltgate-addon.json`, `src/` (Worker, Views unter `src/views/`), `i18n/{de,en}.json`, `test/` (Harness-Tests, View-Tests, HTTP-Fakes), `RELEASES.md`
  - `shelly` – ein Typ `shelly` für Steckdosen, Relais und Zähler (ersetzt `shelly-meter` über `replaces`); was die Verbindung kann, erkennt `src/detect.ts` beim Test (`provides`, Kanäle, Modell), das Gerät liest nach `ctx.provides`; Gen1 REST mit Basic-Auth, Gen2+ RPC mit Digest-Auth, mDNS `_shelly._tcp`; Fake `test/fake-shelly.ts`
  - `tapo` – `tapo-plug` (Messung nur mit `meter.power@1` aus dem Test, P100 ohne), KLAP (aus evcc-addon-switches-tapo) und TPAP (aus dem tapo-Crate, `src/tpap/`, SPAKE2+ über `@noble/curves`), Protokoll im KV, Wartezeit nach abgelehnten Anmeldungen in `src/login-guard.ts` (30 s, verdoppelt bis 15 min, bei gemeldeter Sperre sofort 15 min; „Verbindung testen“ hebt sie auf), View im Slot `device.detail`; `discover.scan` über den UDP-Probe der Tapo-App (TDP Port 20002: Pakete und Filter rein in `src/tdp.ts`, Broadcast-Ziele und Reverse-DNS in `src/net.ts` (in Tests über `vi.mock`), Socket und Timing in `src/discover.ts`), Vorbelegung der E-Mail aus KV `account.email` (gespeichert nach jedem erfolgreichen Login über `onLogin`); Fakes `test/fake-tapo.ts`, `test/fake-tdp.ts`
  - `goe` – `goe-charger`, HTTP-API v2 (`frc`, `amp`, `psm`; `charger.phases@1` nur, wenn der Test `psm` findet); Discovery über mDNS `_go-e_go-eCharger._tcp` nur aus den TXT-Einträgen (`src/discover.ts`, ohne HTTP); `src/force-memory.ts` merkt sich `frc` je Seriennummer im KV und entscheidet bei Neutral über Wiederherstellen (Abstecken, Neustart über den Zähler `rbc`, erstes Neutral mit Auto) oder Annehmen (zweites Neutral binnen 10 min); Fake `test/fake-goe.ts`
  - `lg-ess` – `lg-ess` (Home 8/10 und Home 15, Modell je Abfrage über `detectModel`; PV, Batterie, Steuerung über `backup_soc` nur mit `battery.control@1` aus dem Test; ersetzt `lg-ess-home-8-10`/`lg-ess-home-15`; `assets` Speicher + Erzeuger) und `lg-ess-grid` (`assets` Netz); eine HTTPS-Verbindung je ESS, mDNS `_pmsctrl._tcp`; Fake `test/fake-lg-ess.ts` (Testzertifikat in `test/fixtures/`)
  - `tibber` – `tibber-tariff` (Viertelstundenpreise), `tibber-pulse` mit Feld `connection`: `bridge` (SML-Parser `src/sml.ts`) oder `cloud` (eine WebSocket-Verbindung je Token), ersetzt `tibber-pulse-cloud`/`tibber-pulse-local`, `assets` Netz, Karte `tibber-prices` („Strompreis · Tibber“, Stundenmittel und günstigste Stunde aus `src/price-model.ts`, Säulen `tibber-price-bars` in `src/views/price-bars.ts`, Tage in `ctx.timezone()`); Fake `test/fake-tibber.ts`
  - `forecast-solar` – `forecast-solar-plane`, `RequestScheduler` (≤ 10 Abfragen/h), Karte `forecast-solar-card` („PV-Prognose“: heute, bisher aus `GET /api/v1/history/series` mit Abweichung, morgen; Modell `src/card-model.ts`, SVG `forecast-solar-pv-chart` mit Pfaden aus `src/chart-paths.ts`) mit Link auf die Quelle; Fake `test/fake-forecast-solar.ts`
  - `open-meteo` – `open-meteo-weather` (`weather@1`, alle 15 min, `permissions.location: "read"`), WMO-Codes → Wetterlage in `src/conditions.ts`, Quelle Open-Meteo (CC BY 4.0) in den Daten; Fake `test/fake-open-meteo.ts`
  - `notify` – `notify-ntfy`, `notify-telegram`, `notify-webhook` (ohne Capabilities); über Meldungen der Geräte entscheidet der Core (`VoltgateEvent.notify`, → ADR-040), über allgemeine die Schalter der Addon-Seite, je Kanal `deviceMessages` und `generalMessages` (`src/filter.ts`); Zahl der Kanäle über `ctx.notifications.status`; Meldungen aus der Ruhezeit und nach einem Fehler in der Warteschlange im KV (`src/queue.ts`: höchstens 200, Versuche nach 1, 5, 15 und dann alle 60 min, Verfall nach 24 h bzw. 48 h), gesammelt gesendet (`src/digest.ts`, `notify.digest`); Fake `test/fake-receiver.ts`
  - `evcc-import` – Umstieg von evcc, Seite `evcc-import-page` (nur Admin): Leitfaden in neun Schritten nach `../voltgate/docs/migration-from-evcc.md` (gleiche Nummern). Zustand je Schritt rein in `src/steps.ts` aus den Angaben des Cores (`src/views/facts.ts`, aus der Konfiguration eines Tibber Pulse bleibt nur `connection`) und den Bestätigungen im KV (`src/progress.ts`, Routen `GET /progress` mit `now` der Core-Uhr, `PUT /progress`, `POST /progress/reset`); veraltete Bestätigungen setzt die Seite zurück (`staleConfirmations`). „Schattenbetrieb beenden“ erst nach bestätigtem Stopp von evcc, der Startbefehl im Rückweg erst im Schattenbetrieb und ohne Bestätigungen. Befehle je Installationsart in `src/commands.ts`. Views: Rahmen `import.ts`, Liste `step-list.ts`, Schritte `step-prepare.ts` (1, 2), `step-compare.ts` (3), `import-step.ts` (4, bleibt immer eingehängt), `step-switch.ts` (5, 6), `step-finish.ts` (7–9), `way-back.ts`, Basis `step-element.ts`, Befehlszeile `command.ts`; Testdaten `test/guide-fixtures.ts`. Import: Upload der `evcc.db` (`permissions.upload` 2048 MB, `permissions.history: "write"`), Lesen mit `node:sqlite` (`src/evcc-db.ts`), Zuordnung `sources.ts`/`mapping.ts`, Umrechnung `convert.ts`, Import in Blöcken `importer.ts`, Ablauf `job.ts` (löscht die Datei nach dem Import); der letzte Ladevorgang je Ladepunkt ohne Ende gilt als laufend und bleibt aus (`EvccDb.findRunning`, im Bericht `running`); Testdatenbank `test/fixtures/evcc.db` aus `make-evcc-db.mjs` (`npm run fixture -w @voltgate/addon-evcc-import`)
- `e2e/` – `helpers/fixtures.ts` (Fixture `voltgate`, `ADDONS_DIR`, `CONTROL`), `tests/` (`energy-devices`, `shelly-discovery`, `goe-discovery`, `notify`, `evcc-import`, `weather`, `cards` (Karten Forecast.Solar und Tibber; Karten mit `requires` erscheinen erst nach einem Neuladen der Seite)); REST über `voltgate.api(page)` aus `@voltgate/sdk/testing/playwright` (`createDevice`, `createAsset` für Geräte an Verbindungen, `setHouse`; ab voltgate 0.7.0)
- `scripts/` – `sdk-pack.mjs`, `pack.mjs`
- `vendor/` – Tarballs `voltgate-{sdk,cli,ui}.tgz` von SDK, CLI und UI ohne Versionsnummer im Namen (von Prettier ausgenommen); welche Version installiert ist, zeigt `npm ls @voltgate/sdk`
- `THIRD_PARTY_NOTICES.md` – portierter Code und Vorlagen der Addons (tapo-Crate, evcc, pyess, go-e-API, …); gebündelte npm-Pakete listet `voltgate-addon build` je Addon in `dist/THIRD_PARTY_NOTICES.md`

## Konventionen

- TypeScript, Code und Bezeichner auf Englisch, Kommentare auf Deutsch
- Funktionen höchstens 20 Zeilen ohne Leer- und Kommentarzeilen in `addons/*/src` und `scripts/` (ESLint `max-lines-per-function`); Tests und `e2e/` ausgenommen. DRY
- Zeit und Timer im Addon nur über `ctx.clock` (ESLint); die Core-Uhr läuft im Simulator und in E2E im Zeitraffer
- Sichtbare Texte nur als i18n-Schlüssel `<addon-id>.*`; Elemente einer View heißen `<addon-id>-…`
- Kein `console.*`; Fehler nie verschlucken
- Loggen: Zustände nur beim Wechsel über `changeLog`, Fehler mit Beginn und Ende über `failureLog` (beide `@voltgate/sdk/worker`), nie eine Zeile je Abfrage; Ereignisse (Anmeldung, Befehl) einmal als `debug`. Nie Zugangsdaten (Passwort, Token, `auth_key`, Cookie, Header), E-Mail, Konto-Kennungen, Ziele von Benachrichtigungen, URLs mit Schlüssel oder Koordinaten, Ortsnamen; Tests prüfen das mit den Zugangsdaten des Fakes (→ `../voltgate/docs/addon-development.md#logging`)
- Nur öffentliche Einstiege von `@voltgate/sdk` in Addons (`worker`, `view`, `schema`, `testing`); `@voltgate/sdk/internal` nur in `scripts/`
- Braucht ein Addon eine neue Plattform-Funktion: zuerst im Core-Repo, dann `npm run sdk:pack`, dann `engines.voltgate` anheben
- Gerätetypen: `devices[].provides` nennt, was ein Gerät des Typs höchstens kann; `test()` meldet `provides` (was die Verbindung kann) und `model` (Klartext, ≤ 80 Zeichen), das Gerät liest und meldet nur `ctx.provides`. Ein Typ je Produktfamilie; alte Typen nur über `devices[].replaces` und mit einer Major-Version zusammenlegen
- Release-Hinweise für Nutzer kommen mit der Änderung unter `## Unveröffentlicht` oben in `addons/<id>/RELEASES.md`; beim Release wird daraus `## X.Y.Z (JJJJ-MM-TT)`
- Neue Versionen setzt `npm run release -- addons` im Core-Repo (`voltgate-addon.json`, `package.json`, Lock, `addons/<id>/RELEASES.md` mit `## X.Y.Z (Datum)`); nicht von Hand anheben
- Commits: Conventional Commits auf Deutsch mit dem Addon als Scope, z. B. `fix(shelly): Digest-Auth bei Gen3`
