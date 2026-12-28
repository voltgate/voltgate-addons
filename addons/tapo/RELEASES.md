# Release-Hinweise

## Unveröffentlicht

## 1.3.3 (2026-12-28)

- Lehnt die Steckdose die Anmeldung ab (falsches Passwort), versucht voltgate es erst nach 30
  Sekunden wieder und wartet dann jedes Mal doppelt so lang, höchstens 15 Minuten. Bisher meldete es
  sich alle paar Sekunden an, bis sich die Steckdose sperrte. „Verbindung testen“ versucht es sofort
- Antwortet eine Steckdose nur sehr langsam, bricht voltgate die Anfrage nach 5 Sekunden ab, statt
  beliebig lange zu warten

## 1.3.2 (2026-12-23)

- Log: Ist eine Antwort der Steckdose nicht lesbar, steht im Log nur noch „Response is not a JSON
  object“ statt eines Ausschnitts der Antwort. Der Ausschnitt bestand aus Binärdaten und machte
  Zeilen im Journal unlesbar („[blob data]“)

## 1.3.1 (2026-12-23)

- Log: Stellst du in voltgate den Log-Level auf „Debug“, steht im Log, mit welchem Protokoll (KLAP
  oder TPAP) sich voltgate an der Steckdose anmeldet und warum, wann die Steckdose eine Sitzung
  ablehnt und woher die Leistung kommt. E-Mail und Passwort stehen nie im Log
- Log: Das Ende einer Schutzabschaltung (Überlast, Übertemperatur) steht jetzt im Log („tapo
  protection cleared“)
- Braucht voltgate 0.20.0

## 1.3.0 (2026-12-22)

- Steckdosen, die ihre Leistung nicht im Energiebericht liefern (z. B. P304M), melden sie jetzt
  trotzdem. Liefert eine Steckdose gar keine Leistung, zeigt voltgate einen Fehler statt 0 W
- voltgate merkt sich die MAC-Adresse der Steckdose. Antwortet unter der Adresse plötzlich ein
  anderes Gerät, etwa nach einer neuen IP-Vergabe im Router, sendet voltgate keine Befehle mehr an
  es und zeigt das an der Verbindung an. Am besten gibst du jeder Steckdose im Router eine feste
  Adresse
- Schaltet die Steckdose sich selbst ab (Überhitzung, Überlast oder Überstrom), zeigt voltgate das
  als Fehler am Gerät und steuert sie nicht, bis die Steckdose wieder normal meldet
- Braucht voltgate 0.17.0

## 1.2.0 (2026-12-20)

- Tapo-Steckdosen erscheinen jetzt unter „Gefunden im Netzwerk“. Nach der ersten Steckdose ist die
  E-Mail deines TP-Link-Kontos schon eingetragen, nur das Passwort gibst du jedes Mal ein. Lampen,
  Kameras und Steckdosen im Werkszustand erscheinen nicht
- Braucht voltgate 0.11.0

## 1.1.0 (2026-12-18)

- Der Verbindungstest erkennt, ob die Steckdose misst (P110/P115) oder nur schaltet (P100/P105), und
  zeigt das Modell, z. B. „Tapo P110“, in Liste und Detail. Ohne Messung fragt das Addon keine
  Leistung mehr ab
- Braucht voltgate 0.10.0

## 1.0.0 (2026-12-16)

- Erste eigenständige Version im Repo `voltgate-addons`, übernommen aus dem Core-Repo; inhaltlich
  unverändert. Bis voltgate 0.2.0 war das Addon im Paket mitgeliefert.
