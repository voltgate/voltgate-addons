# Release-Hinweise

## Unveröffentlicht

## 1.1.1 (2026-12-23)

- Log: Stellst du in voltgate den Log-Level auf „Debug“, steht im Log, welches Ereignis kein Kanal
  haben wollte und welche Nachricht über welchen Kanal (ntfy, Telegram, Webhook) hinausging, mit
  Dauer. Inhalt, Thema, Chat-ID, Token und Adresse stehen nie im Log
- Braucht voltgate 0.20.0

## 1.1.0 (2026-12-21)

- ntfy: Beim Anlegen steht im Feld „Thema“ schon ein zufälliger Name wie `voltgate-haus-…` mit zehn Zeichen. Über den Button rechts im Feld erzeugst du einen neuen. So landen die Nachrichten verschiedener Häuser nicht im selben Thema
- Braucht voltgate 0.16 oder neuer

## 1.0.1 (2026-12-21)

- ntfy: Der Hinweis unter „Thema“ nennt ein Beispiel und erinnert daran, dass ein Thema auf ntfy.sh ohne Zugangstoken öffentlich ist und einen schwer zu erratenden Namen braucht. Der Hinweis unter „Zugangstoken“ erklärt, wann du einen Token brauchst

## 1.0.0 (2026-12-16)

- Erste eigenständige Version im Repo `voltgate-addons`, übernommen aus dem Core-Repo; inhaltlich
  unverändert. Bis voltgate 0.2.0 war das Addon im Paket mitgeliefert.
