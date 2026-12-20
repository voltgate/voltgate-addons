# Release-Hinweise

## Unveröffentlicht

## 1.2.0 (2026-12-20)

- go-e-Wallboxen erscheinen jetzt unter „Gefunden im Netzwerk“ und lassen sich mit einem Klick
  anlegen, mit Modell, Seriennummer und Firmware. Das klappt auch, solange die HTTP-API v2 in der
  go-e-App noch aus ist; der Verbindungstest erinnert dich dann daran
- Braucht voltgate 0.11.0

## 1.1.0 (2026-12-18)

- Der Verbindungstest erkennt, ob die Wallbox die Phasen umschalten kann, und zeigt das Modell aus
  dem Gerät, z. B. „go-eCharger Gemini“, in Liste und Detail. Ohne Umschaltung meldet das Addon
  keine Phasen
- Braucht voltgate 0.10.0

## 1.0.0 (2026-12-16)

- Erste eigenständige Version im Repo `voltgate-addons`, übernommen aus dem Core-Repo; inhaltlich
  unverändert. Bis voltgate 0.2.0 war das Addon im Paket mitgeliefert.
