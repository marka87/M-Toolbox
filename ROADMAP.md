# Roadmap

## Speicherverwaltung

- [x] KI-Profilscan und geprüfte Modellkopien für Ollama, Hugging Face und LM Studio
- [x] Lokale Analyse, Tiefenanalyse, Verlaufsvergleich und manuelle Verlagerungsplanung ([Umfang](docs/storage.md))
- [x] Verifizierte Quarantäne für npm-Protokolle zwischen lokalen NTFS-Laufwerken
- [x] Automatische Verlagerung des pip-Standardcaches mit Rücksetzen der Pfadeinstellung
- [x] Verlagerung von Gradle, Cargo, Rustup und npm mit getrennten Rücksetzpunkten
- [ ] Verlagerung weiterer Anwendungen mit Rollback
- [ ] Vollständige Scanergebnisse oberhalb der Speichergrenze und einheitliche Einzeldateivorschau für die bisherigen Kategorien

## Completed

- [x] Dashboard mit Live-Systemmetriken
- [x] Winget-basiertes Software Center
- [x] Backup & Migration (.mtoolbox-Archive)
- [x] Batterie-Manager (Echtzeit-Watt, Entladerate, Akku-Report)
- [x] Cleanup Center
- [x] Repair Center
- [x] Windows-11-Tweaks
- [x] Advanced Tools (Autostart, Hosts)
- [x] Settings und Update-Prüfung
- [x] Kuratierter Katalog mit 88 Softwarepaketen
- [x] Desktop Mini-HUD Widget (Kompakt-Kachel 2x2, Live-Metriken, Always-on-Top, Drag & Drop)

## In Progress

- [ ] Stabilisierung der Release- und CI-Workflows
- [ ] Weitere UI-Politur für große Softwarekataloge

## Planned

- [ ] Erweiterte Filter und Sortierung im Software Center
- [ ] Mehrere Backup-Profile
- [ ] Automatisierte Tests für Parser und UI-Hilfsfunktionen

## Future Ideas

- [ ] Import und Export eigener Softwarekataloge
- [ ] Optionale Benachrichtigungen für Updates
- [ ] Erweiterte Diagnoseberichte als HTML/PDF
- [ ] Mehrsprachige Oberfläche
