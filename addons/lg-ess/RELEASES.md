# Release-Hinweise

## Unveröffentlicht

## 2.1.0 (2026-12-19)

- Beim Einordnen schlägt voltgate für das ESS Speicher und Erzeuger (PV) vor, für den Netzzähler den
  Netzanschluss
- Braucht voltgate 0.10.2

## 2.0.0 (2026-12-18)

- Ein Gerätetyp „LG ESS Home“ für Home 8/10 und Home 15; das Modell erkennt der Verbindungstest und
  zeigt es in Liste und Detail. Die Batterie ist nur steuerbar, wenn der Test die Steuerung erkannt
  hat (ab Firmware-Build 7430)
- Bestehende Geräte „LG ESS Home 8/10“ und „LG ESS Home 15“ werden beim Update übernommen
- Braucht voltgate 0.10.0

## 1.0.0 (2026-12-16)

- Erste eigenständige Version im Repo `voltgate-addons`, übernommen aus dem Core-Repo; inhaltlich
  unverändert. Bis voltgate 0.2.0 war das Addon im Paket mitgeliefert.
