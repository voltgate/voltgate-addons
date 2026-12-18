# Release-Hinweise

## 1.1.0 (2026-12-18)

- Neue Karte „Strompreis · Tibber“ in der Übersicht: der Preis jetzt groß, darunter die günstigste
  Stunde ab jetzt (bzw. „jetzt am günstigsten“), eine Säule je Stunde des Tages, günstige Stunden
  hervorgehoben, und „morgen ab …“, sobald Tibber die Preise für morgen veröffentlicht hat
- Tage und Uhrzeiten gelten jetzt in der Zeitzone deines Hauses, nicht in der deines Browsers
- Braucht voltgate ab 0.6.0

## 1.0.1 (2026-12-16)

- Liefert die Pulse-Bridge keine Zählerdaten, etwa weil die Batterie des Pulse leer ist oder der
  Lesekopf nicht am Zähler sitzt, zeigt der Verbindungstest jetzt einen Hinweis darauf statt
  „HTTP 404“.

## 1.0.0 (2026-12-16)

- Erste eigenständige Version im Repo `voltgate-addons`, übernommen aus dem Core-Repo; inhaltlich
  unverändert. Bis voltgate 0.2.0 war das Addon im Paket mitgeliefert.
