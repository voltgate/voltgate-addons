# Beitragen zu voltgate-addons

Danke, dass du die offiziellen Addons von [voltgate](https://github.com/voltgate/voltgate)
verbessern willst. Hier liegen Geräte- und Dienst-Addons, die das Projekt selbst pflegt (Stufe
`official`). Core, Oberfläche, SDK, Views und Strategien liegen im Repository `voltgate`.

## Neues Addon: hier oder im eigenen Repository?

- **Hier**, wenn das Gerät oder der Dienst verbreitet ist und das Projekt das Addon dauerhaft pflegen
  soll. Das Addon steht dann unter Apache-2.0 und erscheint im Marketplace als offiziell.
- **Im eigenen Repository**, wenn du es selbst pflegen und die Lizenz selbst wählen willst. Lege es mit
  `npx @voltgate/create-addon` an und reiche es im
  [Katalog](https://github.com/voltgate/voltgate-catalog) ein; es erscheint dann als „von Dritten“.

Sprich ein neues Addon vorher in einem Issue an.

## Lizenz deiner Beiträge

Dieses Repository steht unter der [Apache License 2.0](LICENSE). Nach deren Abschnitt 5 steht jeder
Beitrag, den du einreichst (Pull Request, Patch), ebenfalls unter Apache-2.0. Eine zusätzliche
Vereinbarung (CLA) gibt es nicht; das Urheberrecht an deinem Beitrag bleibt bei dir. Code aus diesen
Addons kann später in den Core von voltgate wandern, wenn er dort besser passt.

## Developer Certificate of Origin (DCO)

Mit jedem Commit bestätigst du das [Developer Certificate of Origin 1.1](https://developercertificate.org):
Du hast den Beitrag selbst geschrieben oder darfst ihn unter der Lizenz des Projekts einreichen
(verbindlich ist der englische Text). Dazu gehört in jede Commit-Nachricht eine Zeile `Signed-off-by`
mit deinem Namen und einer erreichbaren E-Mail-Adresse; `git commit -s` schreibt sie selbst,
`git rebase --signoff main` ergänzt vergessene. Ein Pseudonym ist in Ordnung, wenn du unter diesem
Namen bekannt und erreichbar bist. Der Workflow `dco` prüft jeden Pull Request; Merge-Commits sind
ausgenommen.

## Fremder Code, Protokolle und Testdaten

Geräte-Addons entstehen oft nach dem Vorbild anderer Projekte. Dafür gilt:

- Code übernehmen oder portieren nur unter Lizenzen, die mit Apache-2.0 vereinbar sind (`Apache-2.0`,
  `MIT`, `BSD-*`, `ISC`, `0BSD`, `Zlib` …). Kein Code unter Copyleft (GPL, AGPL, LGPL, MPL, EPL …).
- Kein Code und keine Testdaten (Mitschnitte, Antworten von Geräten) aus Quellen ohne Lizenzangabe.
  Eigene Mitschnitte deiner Geräte sind in Ordnung; entferne darin Seriennummern, Schlüssel und
  Zugangsdaten.
- Dokumentation von Herstellern oder anderen Projekten darfst du als Vorlage lesen und in eigenen
  Worten umsetzen.
- Nenne jede Vorlage in [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md): Projekt, Version bzw.
  Commit, Copyright, Lizenz und was übernommen wurde (Code portiert oder nur als Vorlage).

## Ablauf eines Pull Requests

1. Konventionen beachten (Abschnitt „Konventionen“ in der [README](README.md)).
2. `npm run lint` und `npm test` müssen durchlaufen, bei Änderungen am Geräteverhalten oder an Views
   auch `npm run e2e`. Neue Geräte brauchen ein Fake-Gerät und Tests im Worker-Harness.
3. Commit-Nachrichten nach Conventional Commits auf Deutsch, z. B.
   `feat(shelly): Pro 3EM als Zähler`, jeweils mit `Signed-off-by`.
4. Für Nutzer sichtbare Änderungen beschreibst du unter `## Unveröffentlicht` oben in
   `addons/<id>/RELEASES.md` (für Nutzer, nicht für Entwickler). Die Version setzen die Maintainer
   beim Release.
