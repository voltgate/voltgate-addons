# Release-Hinweise

## Unveröffentlicht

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
