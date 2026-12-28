# Release-Hinweise

## Unveröffentlicht

## 1.3.2 (2026-12-28)

- Setzt du in der go-e-App bei angestecktem Auto „Neutral“, stellt voltgate den letzten Zustand
  einmal wieder her. Setzt du es innerhalb von 10 Minuten noch einmal, bleibt es dabei. Nach dem
  Abstecken und nach einem Neustart der Wallbox stellt voltgate Pause bzw. Laden wie bisher wieder her
- Antwortet unter der Adresse eine andere Wallbox, schreibt voltgate auch beim Wiederherstellen
  nichts mehr an sie

## 1.3.1 (2026-12-23)

- Log: Stellst du in voltgate den Log-Level auf „Debug“, steht im Log, welchen Zustand die Wallbox
  meldet (Freigabe, Auto, Strom, Phasen) und welche Werte voltgate an sie sendet. Ein Zustand steht
  nur einmal im Log, wenn er sich ändert, nicht bei jeder Abfrage
- Braucht voltgate 0.20.0

## 1.3.0 (2026-12-22)

- Pausierst du die Wallbox über voltgate (oder lädt sie auf Befehl), bleibt das nach dem Abstecken,
  einem Neustart oder Stromausfall der Wallbox erhalten. Bisher fiel sie dann auf ihre eigene
  Freigabe zurück und lud eventuell ungewollt; voltgate stellt den letzten Zustand wieder her
- voltgate merkt sich die Seriennummer der Wallbox. Antwortet unter der Adresse plötzlich eine
  andere Wallbox, etwa nach einer neuen IP-Vergabe im Router, sendet voltgate keine Befehle mehr an
  sie und zeigt das an der Verbindung an
- Der Ladestrom wird gegen die Grenzen der Wallbox geprüft (Minimum und Maximum aus der go-e-App).
  Ein Wert außerhalb wird abgelehnt statt still angepasst
- Braucht voltgate 0.17.0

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
