# Release-Hinweise

## Unveröffentlicht

## 2.4.0 (2027-01-01)

- Meldet beim LG ESS Home 8 und Home 10 drei Phasen an voltgate. Damit rechnet voltgate die Last am
  Netzanschluss beim Netzladen richtig
- Log bei „Debug“: zeigt, wann das ESS aus dem Netz lädt, und weitere Einstellungen der Batterie.
  Beim Start stehen Wechselrichter und Kapazität im Log
- Braucht voltgate 0.34.0

## 2.3.1 (2026-12-28)

- Die Hilfe zu „Mindest-Ladestand (normal)“ erklärt jetzt, dass dieser Wert bei Notstrom der
  Vorrat für einen Stromausfall ist
- Die Hilfetexte nennen jetzt das kurze Aufwecken: Wechselt der Speicher von „halten“ auf „normal“,
  steht die Reserve etwa 10 Sekunden lang auf 100 % und das Netzladen ist an
- Antwortet das ESS nur sehr langsam, bricht voltgate die Anfrage nach 8 Sekunden ab. Ein Befehl
  samt neuer Anmeldung dauert höchstens 12 Sekunden, danach kommt am ESS nichts mehr verspätet an

## 2.3.0 (2026-12-25)

- Meldet die Reserve (Mindest-Ladestand) an voltgate, wenn voltgate den Speicher steuert.
  „Netzladen nach Prognose“ rechnet damit, solange du am Speicher keine eigene Reserve einträgst
- Braucht voltgate 0.25.0

## 2.2.1 (2026-12-23)

- Log: Stellst du in voltgate den Log-Level auf „Debug“, steht im Log, wann sich voltgate am
  Speicher anmeldet, welche Einstellungen der Batterie es liest und schreibt und wie es einen Modus
  umsetzt (direkt schreiben oder erst die Batterie aufwecken). Jeder Zustand steht nur einmal im
  Log, nicht bei jeder Abfrage
- Braucht voltgate 0.20.0

## 2.2.0 (2026-12-22)

- Der Mindest-Ladestand muss unter dem Ziel-Ladestand liegen. „Verbindung testen“ weist eine
  falsche Einstellung ab; zur Laufzeit lehnt voltgate dann „Laden“ und „Halten“ ab, „Normal“ geht
  immer
- „Normal“ und „Halten“ laden nicht mehr aus dem Netz; nur „Laden“ schaltet das Netzladen des ESS
  ein. „Halten“ hält mindestens den Mindest-Ladestand + 1 %
- Den Modus liest voltgate jetzt vom Speicher (alle 30 Sekunden und nach jedem Befehl). Änderst du
  Reserve oder Netzladen in der LG-App, zeigt voltgate den passenden Modus
- Nach einem Absturz oder Neustart während des Wechsels von „Halten“ auf „Normal“ bleibt der
  Speicher nicht mehr auf 100 % Reserve mit Netzladen stehen. Beim Beenden wartet das Addon, bis der
  Zielwert geschrieben ist
- Lehnt der Speicher eine Einstellung ab oder antwortet ohne Bestätigung, meldet voltgate den Befehl
  als gescheitert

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
