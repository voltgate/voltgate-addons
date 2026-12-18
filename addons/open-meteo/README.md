# Wetter (Open-Meteo)

Aktuelles Wetter am Standort deines Hauses (Haus › Standort) für voltgate: Wetterlage, Temperatur,
Bewölkung und Tag oder Nacht als Capability `weather@1`, alle 15 Minuten. Die Übersicht zeigt es in
der Unterzeile, z. B. „☀ Sonnig, 17 °C · Open-Meteo“.

- Braucht voltgate ab 0.9.0 und die Berechtigung „Standort des Hauses lesen“. An Open-Meteo gehen
  nur Breite und Länge (auf vier Stellen gerundet), nicht die Adresse.
- Einrichten: „Gerät hinzufügen“ › Wetter (Open-Meteo). Ohne Standort meldet das Gerät „Standort
  fehlt“.

## Nutzungsbedingungen

Die Wetterdaten stammen von [Open-Meteo.com](https://open-meteo.com/) und stehen unter
[CC BY 4.0](https://open-meteo.com/en/licence); deshalb steht die Quelle mit Link neben der Anzeige.
Die kostenlose API ist nach den [Nutzungsbedingungen](https://open-meteo.com/en/terms) für die
nicht-kommerzielle Nutzung gedacht; private Hausautomation gehört ausdrücklich dazu. Wer voltgate
kommerziell einsetzt, braucht einen eigenen Zugang bei Open-Meteo oder einen eigenen Server (Feld
„Adresse der API“).
