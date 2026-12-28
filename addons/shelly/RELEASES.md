# Release-Hinweise

## Unveröffentlicht

## 2.1.2 (2026-12-28)

- Meldet ein Zähler (Pro 3EM, Pro EM, PM Mini und ähnliche) einen Fehler der Messung, etwa einen
  fehlenden Stromwandler-Typ oder einen Strom außerhalb des Messbereichs, zeigt voltgate das als
  Fehler am Gerät und rechnet nicht mehr mit dem falschen Wert. Andere Hinweise, etwa eine
  vertauschte Phasenfolge, stehen nur im Log

## 2.1.1 (2026-12-23)

- Log: Stellst du in voltgate den Log-Level auf „Debug“, steht im Log, welches Gerät voltgate
  erkennt (Generation, Firmware, Kanäle), wann es sich neu anmeldet und wann eine Leistung unter der
  Standby-Schwelle als 0 W zählt. Jeder Zustand steht nur einmal im Log, wenn er sich ändert
- Log: Das Ende einer Schutzabschaltung (Überlast, Übertemperatur) steht jetzt im Log („shelly
  protection cleared“)
- Braucht voltgate 0.20.0

## 2.1.0 (2026-12-22)

- Unvollständige Antworten des Shelly (Schaltzustand fehlt, eine Phase des 3EM ungültig oder ohne
  Leistung) zeigt voltgate als Fehler am Gerät, statt 0 W bzw. „aus“ anzunehmen
- voltgate merkt sich die MAC-Adresse des Shelly. Antwortet unter der Adresse plötzlich ein anderes
  Gerät, etwa nach einer neuen IP-Vergabe im Router, sendet voltgate keine Befehle mehr an es und
  zeigt das an der Verbindung an. Am besten gibst du jedem Shelly im Router eine feste Adresse
- Schaltet der Shelly sich selbst ab (Überlast, Übertemperatur oder Spannung), zeigt voltgate das
  als Fehler am Gerät und steuert es nicht, bis der Shelly wieder normal meldet
- Braucht voltgate 0.17.0

## 2.0.0 (2026-12-18)

- Ein Gerätetyp „Shelly“ für Steckdosen, Relais und Zähler; was das Gerät kann, erkennt der
  Verbindungstest, samt Modell (z. B. „Shelly Plug S G3“) und Zahl der Kanäle. Ein Kanal, den das
  Gerät nicht hat, wird beim Test gemeldet
- Bestehende „Shelly-Zähler“ werden beim Update übernommen und messen weiter wie bisher
- Braucht voltgate 0.10.0

## 1.0.0 (2026-12-16)

- Erste eigenständige Version im Repo `voltgate-addons`, übernommen aus dem Core-Repo; inhaltlich
  unverändert. Bis voltgate 0.2.0 war das Addon im Paket mitgeliefert.
