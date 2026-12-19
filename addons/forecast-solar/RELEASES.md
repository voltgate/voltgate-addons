# Release-Hinweise

## Unveröffentlicht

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
