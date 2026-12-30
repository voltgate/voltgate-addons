# Release-Hinweise

## Unveröffentlicht

## 2.0.0 (2026-12-30)

- Welche Meldungen eines Geräts du bekommst, stellst du jetzt am Gerät ein: in der Karte „Benachrichtigungen“ je Meldung „Aus“, „Nur einmal“ oder „Immer“. Neu sind „Gestartet“ und „Fertig“, z. B. wenn die Waschmaschine durch oder das Auto voll ist, auch wenn Steckdose und Kabel verbunden bleiben
- **Einmal neu einstellen:** Die acht Schalter je Kanal entfallen und werden nicht übernommen. „Nicht erreichbar“ und „Ladeplan verfehlt“ sind je Gerät an, „Gestartet“ und „Fertig“ aus. Bisher kam „Beendet“ für jedes Gerät, das willst du jetzt vermutlich bei einzelnen Geräten als „Fertig“ einschalten
- „Regelung pausiert“, „Update verfügbar“, „Addon ausgefallen“ und „Weitere Ereignisse von Addons“ gelten jetzt für alle Kanäle und stehen auf der Seite des Addons. Je Kanal wählst du nur noch, ob er Meldungen der Geräte und allgemeine Meldungen bekommt
- Ruhezeit: Meldungen gehen nicht mehr verloren. Sie kommen am Ende der Ruhezeit mit Uhrzeit, mehrere in einer Nachricht
- Kommt eine Nachricht nicht durch, z. B. ohne Internet, versucht das Addon es bis zu 24 Stunden erneut, auch nach einem Neustart. In seltenen Fällen kommt sie dadurch doppelt an
- Fällt ein Kanal aus, melden es nur deine anderen Kanäle
- Webhook: Statt `session.started` und `session.ended` kommen `consumer.started` und `consumer.finished`. Mehrere gesammelte Meldungen kommen als `notify.digest`, die einzelnen stehen in `data.items` mit `event`, `title`, `message`, `ts` und `data`
- Braucht voltgate 0.29.0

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
