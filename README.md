# voltgate-addons

Offizielle Hersteller- und Dienst-Addons für [voltgate](https://github.com/voltgate/voltgate). Jedes
Addon hat eine eigene Version, eigene Releases (`<id>-v<version>`) und eigene Release-Hinweise
(`addons/<id>/RELEASES.md`). Installiert werden sie über den Marketplace von voltgate oder als ZIP.

| Addon            | Inhalt                                                                                  |
| ---------------- | --------------------------------------------------------------------------------------- |
| `shelly`         | Shelly-Schalter und -Zähler (Gen1 REST, Gen2+ RPC mit Digest-Auth), mDNS `_shelly._tcp` |
| `tapo`           | TP-Link-Tapo-Steckdosen (P100/P110/P115) über KLAP und TPAP                             |
| `goe`            | go-eCharger über die lokale HTTP-API v2 (Strom, Phasen, Zähler)                         |
| `lg-ess`         | LG ESS Home 8/10 und Home 15 (PV, Speicher mit Steuerung, Netz), mDNS `_pmsctrl._tcp`   |
| `tibber`         | Tibber: Viertelstundenpreise, Pulse über die Tibber-API oder lokal über die Bridge      |
| `forecast-solar` | PV-Prognose je Dachfläche über Forecast.Solar, Karte für die Übersicht                  |
| `open-meteo`     | Aktuelles Wetter am Standort über Open-Meteo für die Übersicht                          |
| `notify`         | Benachrichtigungen über ntfy, Telegram oder Webhook                                     |
| `evcc-import`    | Historie und Ladevorgänge aus einer `evcc.db` übernehmen                                |

Views, Strategien und den Simulator bringt voltgate selbst mit; sie liegen im Core-Repo.

## Entwicklung

Voraussetzung ist Node 26. `@voltgate/sdk`, `@voltgate/cli` und `@voltgate/ui` liegen bis zur
Veröffentlichung auf npm als Tarballs in `vendor/`.

```sh
npm install                       # Abhängigkeiten (Tarballs aus vendor/)
npm test                          # Vitest: Worker- und Logiktests, View-Tests in happy-dom
npm run lint                      # ESLint, Prettier, tsc, Build und `voltgate-addon validate` je Addon
npm run e2e                       # Playwright gegen den Core aus @voltgate/cli, mit den HTTP-Fakes
npx voltgate-addon dev addons/shelly   # voltgate mit Simulator und dem Addon, Hot-Reload
```

### Neue Version von SDK, CLI oder UI übernehmen

Braucht ein Addon eine Änderung an der Plattform, kommt sie zuerst ins Core-Repo. Danach:

```sh
(cd ../voltgate && npm run build)  # Core-Repo bauen
npm run sdk:pack                  # Tarballs nach vendor/, package.json und package-lock.json anpassen
npm run lint && npm test          # prüft auch engines.voltgate gegen die API-Version des SDK
```

Nutzt ein Addon eine neue Funktion der Plattform, steigt die Untergrenze in `engines.voltgate` seines
`voltgate-addon.json` auf die API-Version, die sie eingeführt hat. `voltgate-addon validate` lehnt ein
Addon ab, dessen Bereich die API-Version des SDK nicht enthält, gegen das gebaut wird.

## Release

1. Version in `addons/<id>/voltgate-addon.json` und `addons/<id>/package.json` erhöhen, Eintrag in
   `addons/<id>/RELEASES.md` (`## X.Y.Z (YYYY-MM-DD)`). Der Abschnitt der Version wird zum
   Release-Hinweis im Marketplace (`notes`, Klartext, höchstens 4000 Zeichen, sonst gekürzt), das Datum
   zu `published`. Für Nutzer schreiben, nicht für Entwickler
2. `npm run release`: baut nur Addons, deren Version noch nicht im Katalog steht, legt die ZIPs unter
   `dist/addons/` ab und schreibt `../voltgate-catalog/addons/<id>.yaml` (Vorabversionen im Kanal `beta`;
   bei einem neuen Addon dazu `added`, das es 30 Tage lang als „neu“ zeigt). Fehlt der Abschnitt in
   `RELEASES.md`, warnt der Befehl
3. Je Addon das Release mit dem Befehl aus der Ausgabe anlegen (`gh release create <id>-v<version> …`)
4. Im Katalog-Repo `npm run check`, dann committen

## Konventionen

Wie im Core-Repo: TypeScript, Code auf Englisch, Kommentare auf Deutsch, Funktionen höchstens 20 Zeilen
(außer in Tests), kein `console.*`, Zeit und Timer nur über `ctx.clock`, sichtbare Texte nur als
i18n-Schlüssel `<addon-id>.*`, Commits nach Conventional Commits auf Deutsch.

## Lizenz

Apache-2.0. Vorlagen und portierter Code: [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md). Beiträge
(Lizenz, DCO, Testdaten): [CONTRIBUTING.md](CONTRIBUTING.md).
