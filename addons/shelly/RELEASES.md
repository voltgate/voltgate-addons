# Release-Hinweise

## Unveröffentlicht

## 2.0.0 (2026-12-18)

- Ein Gerätetyp „Shelly“ für Steckdosen, Relais und Zähler; was das Gerät kann, erkennt der
  Verbindungstest, samt Modell (z. B. „Shelly Plug S G3“) und Zahl der Kanäle. Ein Kanal, den das
  Gerät nicht hat, wird beim Test gemeldet
- Bestehende „Shelly-Zähler“ werden beim Update übernommen und messen weiter wie bisher
- Braucht voltgate 0.10.0

## 1.0.0 (2026-12-16)

- Erste eigenständige Version im Repo `voltgate-addons`, übernommen aus dem Core-Repo; inhaltlich
  unverändert. Bis voltgate 0.2.0 war das Addon im Paket mitgeliefert.
