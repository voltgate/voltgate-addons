# Release-Hinweise

## Unveröffentlicht

## 1.4.2 (2027-01-02)

- Übersicht → PV-Prognose: Die Linie „Prognose“ ist in der Legende jetzt gestrichelt wie im Diagramm

## 1.4.1 (2026-12-29)

- Braucht voltgate 0.27.0

## 1.4.0 (2026-12-23)

- Übersicht → PV-Prognose: Die Legende steht als eigene Zeile direkt unter dem Titel, das Diagramm
  beginnt darunter auf derselben Höhe wie in „Heute“ und „Strompreis“. Braucht voltgate 0.21.0

## 1.3.2 (2026-12-23)

- Meldet Forecast.Solar einen Fehler mit dem Standort (zum Beispiel „No PVGIS database available
  for …“), stehen die Koordinaten weder im Log noch in der Fehlermeldung am Gerät. Bisher landeten
  sie über die Fehlermeldung am Gerät trotzdem im Log

## 1.3.1 (2026-12-23)

- Log: Stellst du in voltgate den Log-Level auf „Debug“, steht im Log, wann voltgate welche
  Dachfläche abfragt, welches Abfragelimit Forecast.Solar meldet (nur wenn es sich ändert) und ob
  nach einem Neustart der gespeicherte Stand übernommen wurde. Standort, Ort und API-Key stehen nie
  im Log, auch nicht in Fehlermeldungen
- Braucht voltgate 0.20.0

## 1.3.0 (2026-12-22)

- Fährst du in der Karte „PV-Prognose“ mit der Maus über das Diagramm, zeigt die Leiste statt der Werte für heute die Prognose und die Ist-Erzeugung zu dieser Uhrzeit
- Die Karte passt sich wieder ihrer Spalte an, wenn die Übersicht schmaler wird, etwa nach dem Ausklappen der Seitenleiste

## 1.2.1 (2026-12-22)

- Verständlicher Hinweis, wenn Forecast.Solar keine Daten von PVGIS bekommt. Das passiert vor allem nach einer Änderung von Neigung oder Ausrichtung, solange PVGIS nicht erreichbar ist. Bisher zeigte der Verbindungstest nur „No PVGIS database available“. Jetzt erklärt er, dass das meist vorübergehend ist, dass du trotzdem speichern kannst und dass voltgate alle 15 Minuten neu abfragt
- Die Karte „PV-Prognose“ verschwindet nicht mehr, wenn keine Dachfläche eine Prognose hat. Sie sagt dann, dass die Prognose fehlt, und führt zu den Geräten. Fehlt nur ein Teil der Flächen, nennt sie, wie viele, weil die Werte dann zu niedrig sind

## 1.2.0 (2026-12-21)

- Karte „PV-Prognose“ in der Übersicht im neuen Aufbau wie „Heute“: Diagramm mit Prognose und Ist, darunter eine Leiste mit der Prognose für heute, der Erzeugung bisher, der Abweichung und der Prognose für morgen
- Beim Anordnen der Übersicht wählst du, ob die Karte einen Tag oder zwei Tage (heute und morgen) zeigt. Bei zwei Tagen steht in der Leiste die Summe beider Tage statt der Abweichung
- Braucht voltgate 0.14.2

## 1.1.1 (2026-12-21)

- Nach einem Neustart von voltgate ist die Prognose aller Dachflächen sofort wieder da. Bisher kamen die Flächen nacheinander im Abstand von einigen Minuten zurück, weil Forecast.Solar die Zahl der Abfragen begrenzt. So lange zeigten die Übersicht und die Karte „PV-Prognose“ zu wenig, und Strategien planten mit zu wenig PV. Das Addon merkt sich jetzt den letzten Stand jeder Fläche, höchstens drei Stunden lang, und fragt erst eine Stunde danach neu ab. Nach einer Änderung der Fläche oder des Standorts fragt es sofort neu ab

## 1.1.0 (2026-12-18)

- Braucht voltgate ab 0.9.0. Das Addon liest den Standort aus Haus › Standort jetzt mit der neuen
  Berechtigung „Standort des Hauses lesen“. Ohne eigene Koordinaten im Addon fehlt die Prognose mit
  einem älteren Stand des Addons, sobald voltgate 0.9.0 läuft: Aktualisiere deshalb auf 1.1.0.
- Neue Karte „PV-Prognose“ in der Übersicht: Prognose für heute, die Erzeugung bisher mit der
  Abweichung von der Prognose, ein Tagesdiagramm mit Prognose und Ist und die Prognose für morgen.
  Tage gelten in der Zeitzone deines Hauses

## 1.0.0 (2026-12-16)

- Erste eigenständige Version im Repo `voltgate-addons`, übernommen aus dem Core-Repo; inhaltlich
  unverändert. Bis voltgate 0.2.0 war das Addon im Paket mitgeliefert.
