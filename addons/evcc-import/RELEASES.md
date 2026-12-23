# Release-Hinweise

## Unveröffentlicht

## 1.0.4 (2026-12-23)

- Log: Beim Log-Level „Debug“ steht im Log, wie viele Quellen die hochgeladene Datei hat und wie
  viele Zeilen jeder Block des Imports geschrieben bzw. übersprungen hat. Eine abgelehnte Datei
  steht mit Grund im Log. Der Dateiname steht nie im Log
- Braucht voltgate 0.20.0

## 1.0.3 (2026-12-21)

- Die Seite verlinkt die Checkliste für den Umstieg von evcc zu voltgate (Schritt für Schritt mit Schattenbetrieb). Die Übersicht von voltgate zeigt den Link nicht mehr.
- „Zur Historie“ öffnet den Verlauf von voltgate (ab voltgate 0.6.0 unter einer festen Adresse).
- Die Seite hat den neuen Seitenkopf von voltgate 0.6.0 mit Titel und Kurzbeschreibung.
- Braucht voltgate 0.6.0 oder neuer.

## 1.0.1 (2026-12-16)

- Eine ungültige Zuordnung in der Vorschau antwortet mit Status 422 statt 400, wie die übrigen
  fachlichen Fehler von voltgate ab 0.4.0. Der Fehlercode `invalid-mapping` bleibt gleich.

## 1.0.0 (2026-12-16)

- Erste eigenständige Version im Repo `voltgate-addons`, übernommen aus dem Core-Repo; inhaltlich
  unverändert.
