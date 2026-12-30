# M-Toolbox

> Moderne Windows-11-System-Utility-Suite für Wartung, Diagnose, Reparatur und Optimierung.

[![Version](https://img.shields.io/github/package-json/v/marka87/M-Toolbox?label=version)](https://github.com/marka87/M-Toolbox/releases)
[![License](https://img.shields.io/github/license/marka87/M-Toolbox)](LICENSE)
[![Platform](https://img.shields.io/badge/platform-Windows%2011%20x64-0078D4)](https://www.microsoft.com/windows/windows-11)
[![Electron](https://img.shields.io/badge/Electron-34-47848F)](https://www.electronjs.org/)
[![TypeScript](https://img.shields.io/badge/TypeScript-5.7-3178C6)](https://www.typescriptlang.org/)
[![React](https://img.shields.io/badge/React-18-61DAFB)](https://react.dev/)

M-Toolbox bündelt native Windows-Werkzeuge, PowerShell, Winget und eine moderne Fluent-Oberfläche in einer Desktop-Anwendung. Die Suite arbeitet lokal und bietet verständliche, nachvollziehbare Aktionen für Administration und tägliche Pflege.

## Features

- **Dashboard** – CPU, RAM, GPU, Speicher, Betriebssystem und Live-Metriken.
- **Software Center** – Kuratierter Winget-Katalog, Suche, Kategorien, Batch-Installation und Updates.
- **Backup & Migration** – Vollständige Systemmigration & Reinstall-Archiv (`.mtoolbox`), Winget-Pakete, Registry, App-Daten, Browser-Profile und Wiederherstellungs-Assistent.
- **Batterie-Manager** – Laptop-Akku-Management, Echtzeit-Watt-Überwachung (Entlade-/Laderate in W), Zellspannung, Kapazitäts- und Verschleißgradanalyse (Wh / mWh), interaktiver HTML-Akkubericht, Windows-Energieschemas und Direktlink zum Windows-Energiemodus.
- **Desktop Mini-HUD Widget** – Schwebendes, transparentes 2×2 Desktop-Overlay für CPU, RAM, GPU und Akku (inkl. Entlade-Wattage), Always-on-Top und Drag & Drop.
- **[Speicheranalyse](docs/storage.md)** – KI-Speicheranalyse und geprüfte Modellkopien, Ordnerbaum, Größenvergleich, lokale App-Zuordnung, Speicherverlauf, automatische Verlagerung für Gradle, Cargo, Rustup, npm und pip, Zielprüfung und Quarantäne für alte npm-Protokolle.
- **Cleanup Center & Bloatware-Entfernung** – Temporäre Dateien, Windows Update Cache Bereinigung mit UAC-Dienststeuerung, Browser-Caches, Crash Dumps und integrierte **Windows Bloatware-Erkennung & Deinstallation** mit Sicherheitsbewertung (Ampelsystem).
- **Repair Center** – SFC, DISM RestoreHealth, Windows-Update-Reset, Netzwerk (DNS, Winsock, IP), Druckwarteschlange, Explorer, Windows Search und Microsoft Store.
- **Tweaks** – Explorer-, Taskleisten-, Datenschutz-, Gaming- und System-Anpassungen, jeweils einzeln schaltbar und rückgängig zu machen.
- **Advanced Tools** – Autostart-Verwaltung (aktivieren/deaktivieren wie im Task-Manager) und Hosts-Datei-Editor.
- **Settings** – Themes, Akzentfarben, Autostart, Updates, Cache und Systeminformationen.

## Screenshots

| Dashboard | Software Center |
| --- | --- |
| ![Dashboard](docs/screenshots/dashboard.png) | ![Software Center](docs/screenshots/software-center.png) |

| Cleanup Center | Tweaks |
| --- | --- |
| ![Cleanup Center](docs/screenshots/cleanup-center.png) | ![Tweaks Center](docs/screenshots/tweaks-center.png) |

## Installation

1. Lade die aktuelle Setup-Datei oder die portable Version aus den [GitHub Releases](https://github.com/marka87/M-Toolbox/releases).
2. Starte den Installer als normaler Windows-Benutzer.
3. Für einzelne Reparatur- und Systemaktionen fordert M-Toolbox bei Bedarf Administratorrechte an.

Voraussetzungen:

- Windows 11 x64
- Winget für das Software Center
- PowerShell 5.1 oder neuer

### 💡 Energie- und Laptop-Tipp (Nvidia Optimus / Hybrid-Grafik)

Auf Notebooks mit zwei Grafikkarten (integrierte Intel/AMD iGPU + dedizierte Nvidia dGPU) empfiehlt es sich, M-Toolbox der stromsparenden Grafikeinheit zuzuweisen, damit die dedizierte GPU im Leerlauf und Akkubetrieb im stromsparenden Ruhezustand (Zero-Power-State) verbleibt:
1. Öffne **Windows-Einstellungen → System → Anzeige → Grafik**.
2. Wähle **M-Toolbox** in der Liste (oder füge `M-Toolbox.exe` hinzu).
3. Klicke auf **Optionen** und wähle **„Energiesparen“** (integrierte GPU).

> Ergänzend: In den M-Toolbox-Einstellungen ist die Option *„GPU-Auslastung anzeigen“* standardmäßig deaktiviert, sodass weder `nvidia-smi` noch WMI-GPU-Zähler abgefragt werden und die dGPU ungestört schlafen kann.

## Entwicklung

```powershell
git clone https://github.com/marka87/M-Toolbox.git
cd M-Toolbox
npm ci
npm run dev
```

Weitere Regeln und bekannte Windows-Entwicklungsdetails stehen in [`AGENT_GUIDE.md`](AGENT_GUIDE.md).

## Build

```powershell
npm run typecheck
npm run build:renderer
npm run build:setup
npm run build:portable
```

Die fertigen Dateien werden in `release/` abgelegt. Alternativ stehen [`release.cmd`](release.cmd) und [`release.ps1`](release.ps1) zur Verfügung.

## Projektstruktur

```text
src/
├── main/                 # Electron Main Process und native Services
├── preload/              # Sichere Context-Bridge
├── renderer/             # React-Oberfläche
└── shared/               # IPC-Kanäle und gemeinsame Typen
.github/                 # Workflows, Templates und Dependabot
docs/                    # Screenshots, Assets und Projekt-Dokumentation
```

## Roadmap

Der aktuelle Stand und geplante Arbeiten stehen in [`ROADMAP.md`](ROADMAP.md).

## Changelog

Release-Historie nach Keep-a-Changelog: [`CHANGELOG.md`](CHANGELOG.md).

## Lizenz

M-Toolbox ist unter der [MIT-Lizenz](LICENSE) veröffentlicht.

## Credits

- **Mark Angyal** – Projekt und Maintainer
- Electron, React, TypeScript, Vite, Tailwind CSS, SQLite, Winget und Windows-Systemwerkzeuge

## Support

Für Fehler, Vorschläge und Fragen siehe [`SUPPORT.md`](SUPPORT.md). Sicherheitsprobleme bitte ausschließlich gemäß [`SECURITY.md`](SECURITY.md) melden.
