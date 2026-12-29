# Release-Hinweise

## Unveröffentlicht

## 2.4.3 (2026-12-29)

- Braucht voltgate 0.27.0

## 2.4.2 (2026-12-28)

- Fehlt in den Preisen von Tibber eine Viertelstunde, bleibt dort eine Lücke. Bisher galt der Preis
  davor bis zu eine Stunde lang weiter
- Fehlermeldungen am Gerät und im Log nennen die Kennung deines Zuhauses nicht mehr

## 2.4.1 (2026-12-25)

- Tibber Pulse (Bridge): Liefert die Bridge mitten in einem Telegramm des Zählers ein
  unvollständiges Telegramm, fragt voltgate sie nach einer halben Sekunde noch einmal ab, statt
  gleich einen Fehler zu melden. Die kurzen Meldungen „Regelung pausiert“ und die Warnungen „No
  valid SML frame“ im Log werden dadurch deutlich seltener.

## 2.4.0 (2026-12-23)

- Übersicht → Strompreis: Die Säulen beginnen auf derselben Höhe wie die Diagramme in „Heute“ und
  „PV-Prognose“. Braucht voltgate 0.21.0

## 2.3.1 (2026-12-23)

- Log: Stellst du in voltgate den Log-Level auf „Debug“, steht im Log, unter welchem Pfad die Bridge
  antwortet, ob der Zähler fehlerhafte Pakete schickt, wann sich die Live-Verbindung der Cloud
  verbindet und ob ihre Messungen verspätet ankommen. Jeder Zustand steht nur einmal im Log, wenn
  er sich ändert
- Log: Sind die Strompreise nach einem Fehler wieder abrufbar, steht das jetzt im Log („tibber
  prices available again“), ebenso das Ende einer hängenden Bridge mit der Dauer
- Braucht voltgate 0.20.0

## 2.3.0 (2026-12-22)

- Fährst du in der Karte „Strompreis“ mit der Maus über eine Säule, zeigt die Leiste statt des Preises von jetzt die Stunde und ihren Preis
- Die Karte passt sich wieder ihrer Spalte an, wenn die Übersicht schmaler wird, etwa nach dem Ausklappen der Seitenleiste

## 2.2.2 (2026-12-22)

- Hängt der Lesekopf des Pulse und schickt die Bridge immer dasselbe Telegramm, gilt der Netzwert
  nicht mehr als aktuell: voltgate meldet nur neue Telegramme, der Wert veraltet nach kurzer Zeit,
  und die Regelung schaltet nicht mehr nach einer eingefrorenen Messung
- Kommen Messungen aus der Tibber-Cloud verspätet an, rechnet voltgate mit ihrem Zeitpunkt statt mit
  dem Zeitpunkt des Empfangs

## 2.2.1 (2026-12-21)

- Karte „Strompreis“: Die Säulen der vergangenen Stunden sind wieder gut zu sehen. Die aktuelle Stunde bleibt farbig markiert

## 2.2.0 (2026-12-21)

- Karte „Strompreis“ in der Übersicht im neuen Aufbau wie „Heute“: Säulen je Stunde, darunter eine Leiste mit dem Preis jetzt, der günstigsten Stunde, dem Mittel des Tages und dem niedrigsten Preis von morgen
- Beim Anordnen der Übersicht wählst du, ob die Karte einen Tag oder zwei Tage (heute und morgen) zeigt. Solange Tibber die Preise für morgen noch nicht veröffentlicht hat, steht dort „Preise für morgen ab ca. 13 Uhr“
- Braucht voltgate 0.14.2

## 2.1.0 (2026-12-19)

- Tibber Pulse startet beim Einordnen als Netzanschluss
- Braucht voltgate 0.10.2

## 2.0.0 (2026-12-18)

- Ein Gerätetyp „Tibber Pulse“ für beide Zugänge: Unter „Verbindung“ wählst du die Bridge im
  Heimnetz (empfohlen) oder die Tibber-Cloud; das Formular zeigt nur die Felder dazu. Der Test
  erkennt den Pulse als Netzzähler und zeigt das Modell
- Bestehende Geräte „Tibber Pulse (Cloud)“ und „Tibber Pulse (lokal)“ werden beim Update übernommen
- Über die Cloud gilt ein Wert jetzt nach 30 s statt nach 60 s als veraltet, wie über die Bridge
- Braucht voltgate 0.10.0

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
