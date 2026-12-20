# Release-Hinweise

## Unveröffentlicht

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
