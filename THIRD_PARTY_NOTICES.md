# Hinweise zu Fremdquellen

Die Abhängigkeiten, die ein Addon bündelt, listet `voltgate-addon build` in der
`THIRD_PARTY_NOTICES.md` des gebauten Addons (`addons/<id>/dist/`, auch in der ZIP). Diese Datei
nennt Code und Vorlagen, die in die Quellen der Addons eingeflossen sind.

## Portierter Code und Vorlagen

Diese Projekte stehen unter der MIT-Lizenz; ihr Code wurde portiert bzw. diente als Vorlage.

- **tapo** (Rust-Crate) 0.13.0, Commit `cc9c85ab33397d388f7d0ba7db25eca1d35ad97b`,
  github.com/mihai-dinculescu/tapo, Copyright (c) 2022-2025 Mihai Dinculescu, MIT:
  TPAP (SPAKE2+, AES-CCM, Passwort-Varianten) portiert nach `addons/tapo/src/tpap/`; die Testvektoren
  in `addons/tapo/test/tpap-vectors.test.ts` stammen aus dem Crate
- **tapo** (Go) v1.1.0, github.com/insomniacslk/tapo, Copyright (c) 2023 Andrea Barberio, MIT:
  KLAP-Protokoll, über `evcc-addon-switches-tapo` portiert nach `addons/tapo/src/klap.ts`
- **evcc**, github.com/evcc-io/evcc, Copyright (c) evcc.io (andig, naltatis, premultiply), MIT: Ablauf der Shelly-Anbindung
  (`meter/shelly/*`, `charger/shelly.go`) als Vorlage für `addons/shelly/` (Erkennung über `/shelly`,
  Gen1/Gen2+, Digest-Auth, Wattminuten); kein Code übernommen. Außerdem Vorlage für
  `addons/lg-ess/` (`meter/lgpcs`: Feldnamen von Home 8/10 und Home 15, Vorzeichen, Neuanmeldung bei
  HTTP 405, `backup_soc`-Steuerung mit Weck-Workaround, Firmware-Grenze 7430) und für die
  Neuverbindung von `addons/tibber/src/live.ts` (`meter/tibber-pulse.go`: Backoff 30 s bis 10 min);
  kein Code übernommen
- **pyess**, github.com/gluap/pyess, Copyright (c) 2019-2020 Paul Görgen, MIT: Endpunkte und Ablauf der
  lokalen LG-ESS-Schnittstelle (Anmeldung, `essinfo/home`, `setting/systeminfo`, mDNS
  `_pmsctrl._tcp`) als Vorlage für `addons/lg-ess/`; kein Code übernommen

Weitere Quellen ohne übernommenen Code:

- **go-eCharger-API-v2**, github.com/goecharger/go-eCharger-API-v2 (Dokumentation des Herstellers,
  ohne Lizenzangabe): Grundlage von `addons/goe/`; der go-e-Treiber von evcc wurde nicht verwendet
- **ha-tibber-pulse-local**, github.com/marq24/ha-tibber-pulse-local, Apache-2.0: Endpunkte der
  Pulse-Bridge (`/data.json`, `/node_data.json`) und die Anleitung zum Freischalten des Webservers
  (in eigenen Worten im Gerätetyp `tibber-pulse-local`)
- **libsml-testing**, github.com/devZer0/libsml-testing (Sammlung von SML-Mitschnitten realer
  Zähler zum Testen von Parsern, ohne Lizenzangabe): drei Rahmen als Testdaten in
  `addons/tibber/test/sml-dumps.ts`; nicht Teil der Auslieferung

## Daten

- **Open-Meteo**, open-meteo.com: Wetterdaten unter CC BY 4.0 (open-meteo.com/en/licence). Das Addon
  `open-meteo` meldet Open-Meteo als Quelle samt Link (`source`, `sourceUrl` von `weather@1`); die
  Übersicht von voltgate zeigt die Angabe neben dem Wetter. Die kostenlose API ist nur für
  nicht-kommerzielle Nutzung gedacht (open-meteo.com/en/terms)
