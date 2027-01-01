# Release-Hinweise

## Unveröffentlicht

## 1.1.0 (2027-01-01)

- Das Addon heißt jetzt „Umstieg von evcc“ und führt dich in neun Schritten von evcc zu voltgate. Es
  zeigt, was erledigt ist und was noch fehlt, und öffnet immer den nächsten offenen Schritt. Der
  Import der Historie ist Schritt 4
- Umstellen: Du bekommst die Befehle zum Sichern und Stoppen von evcc, passend für Paket, Docker oder
  Home Assistant. Erst wenn du bestätigst, dass evcc gestoppt ist, kannst du den Schattenbetrieb
  beenden
- Zurück zu evcc: Der Rückweg schaltet zuerst den Schattenbetrieb ein und zeigt danach, wie du evcc
  wieder startest
- Regelt voltgate, ohne dass du das Stoppen von evcc bestätigt hast, warnt die Seite
- Damit Ladevorgänge aus dem Schattenbetrieb nicht doppelt erscheinen, aktualisiere zuerst voltgate. Du
  brauchst dafür voltgate 0.36.0 oder neuer
- Historie übernehmen: Die Seite erklärt jetzt den Weg über die Sicherung, die du in evcc selbst
  herunterlädst. evcc darf dabei weiterlaufen. Die Kopie per Terminal geht weiterhin, aber erst,
  wenn evcc gestoppt ist, sonst fehlen die neuesten Einträge
- Nach dem Import löscht das Addon die hochgeladene Datei, denn sie enthält auch Zugangsdaten deiner
  Geräte. Eine Datei aus einem früheren Import löscht es beim nächsten Start. Scheitert der Import,
  bleibt die Datei für einen neuen Versuch
- Ein Ladevorgang, der bei der Sicherung noch läuft, wird nicht mehr mit halbem Stand übernommen. Der
  Bericht nennt ihn, und die nächste Sicherung bringt ihn vollständig
- Tage, die voltgate nur teilweise aufgezeichnet hat, ergänzt der Import auf den ganzen Tag. Auch dafür
  brauchst du voltgate 0.36.0 oder neuer
- Die Zuordnung weist darauf hin, dass ein späterer Import nichts mehr ändert, was schon übernommen ist
- Eine verschlüsselte Sicherung aus evcc lehnt das Addon ab und sagt, was zu tun ist

## 1.0.4 (2026-12-23)

- Log: Beim Log-Level „Debug“ steht im Log, wie viele Quellen die hochgeladene Datei hat und wie
  viele Zeilen jeder Block des Imports geschrieben bzw. übersprungen hat. Eine abgelehnte Datei
  steht mit Grund im Log. Der Dateiname steht nie im Log
- Braucht voltgate 0.20.0

## 1.0.3 (2026-12-21)

- Die Seite verlinkt die Checkliste für den Umstieg von evcc zu voltgate (Schritt für Schritt mit Schattenbetrieb). Die Übersicht von voltgate zeigt den Link nicht mehr.
- „Zur Historie“ öffnet den Verlauf von voltgate (ab voltgate 0.6.0 unter einer festen Adresse).
- Die Seite hat den neuen Seitenkopf von voltgate 0.6.0 mit Titel und Kurzbeschreibung.
- Braucht voltgate 0.6.0 oder neuer.

## 1.0.1 (2026-12-16)

- Eine ungültige Zuordnung in der Vorschau antwortet mit Status 422 statt 400, wie die übrigen
  fachlichen Fehler von voltgate ab 0.4.0. Der Fehlercode `invalid-mapping` bleibt gleich.

## 1.0.0 (2026-12-16)

- Erste eigenständige Version im Repo `voltgate-addons`, übernommen aus dem Core-Repo; inhaltlich
  unverändert.
