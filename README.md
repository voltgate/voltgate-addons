# voltgate-addons

Offizielle Hersteller- und Dienst-Addons für [voltgate](https://github.com/voltgate/voltgate). Jedes
Addon hat eine eigene Version, eigene Releases (`<id>-v<version>`) und eigene Release-Hinweise
(`addons/<id>/RELEASES.md`). Installiert werden sie über den Marketplace von voltgate oder als ZIP.

| Addon            | Inhalt                                                                                  |
| ---------------- | --------------------------------------------------------------------------------------- |
| `shelly`         | Shelly-Schalter und -Zähler (Gen1 REST, Gen2+ RPC mit Digest-Auth), mDNS `_shelly._tcp` |
| `tapo`           | TP-Link-Tapo-Steckdosen (P100/P110/P115) über KLAP und TPAP, Suche per UDP-Probe        |
| `goe`            | go-eCharger über die lokale HTTP-API v2 (Strom, Phasen, Zähler), mDNS                   |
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
npm run sdk:pack                  # Tarballs nach vendor/voltgate-*.tgz, package-lock.json erneuern
npm run lint && npm test          # prüft auch engines.voltgate gegen die API-Version des SDK
```

Nutzt ein Addon eine neue Funktion der Plattform, steigt die Untergrenze in `engines.voltgate` seines
`voltgate-addon.json` auf die API-Version, die sie eingeführt hat. `voltgate-addon validate` lehnt ein
Addon ab, dessen Bereich die API-Version des SDK nicht enthält, gegen das gebaut wird.

## Release

Releases laufen über das Core-Repo ([voltgate](https://github.com/voltgate/voltgate)), das auch den
Katalog bedient:

```sh
cd ../voltgate
npm run ship -- addons                         # Addons mit Hinweisen unter „## Unveröffentlicht“
npm run ship -- addons lg-ess:minor tibber:patch --dry-run
npm run ship -- addons lg-ess:minor tibber:patch
```

Der Befehl hebt die Versionen an (`voltgate-addon.json`, `package.json`, Lock), macht aus
`## Unveröffentlicht` in `addons/<id>/RELEASES.md` den Abschnitt `## X.Y.Z (YYYY-MM-DD)`, prüft
(lint, test, e2e), baut mit `npm run release` die ZIPs und Katalog-Einträge und committet. Nach einer
Zusammenfassung und einer Rückfrage legt er je Addon das Release `<id>-v<version>` an
(`--latest=false`), prüft die Downloads, committet im Katalog-Repo und wartet auf die Freigabe der
Signatur. Der Abschnitt der Version wird zum Release-Hinweis im Marketplace (`notes`, Klartext,
höchstens 4000 Zeichen, sonst gekürzt), das Datum zu `published`. Für Nutzer schreiben, nicht für
Entwickler. Bricht etwas ab, setzt derselbe Aufruf mit `--continue` fort.

`npm run release` allein baut nur Addons, deren Version noch nicht im Katalog steht, legt die ZIPs
unter `dist/addons/` ab und schreibt `../voltgate-catalog/addons/<id>.yaml` (Vorabversionen im Kanal
`beta`; bei einem neuen Addon dazu `added`, das es 30 Tage lang als „neu“ zeigt).

## Konventionen

Wie im Core-Repo: TypeScript, Code auf Englisch, Kommentare auf Deutsch, Funktionen höchstens 20 Zeilen
(außer in Tests), kein `console.*`, Zeit und Timer nur über `ctx.clock`, sichtbare Texte nur als
i18n-Schlüssel `<addon-id>.*`, Commits nach Conventional Commits auf Deutsch.

## Lizenz

Apache-2.0. Vorlagen und portierter Code: [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md). Beiträge
(Lizenz, DCO, Testdaten): [CONTRIBUTING.md](CONTRIBUTING.md).
