# STATUS – M-Toolbox (Stand 2026-12-14, v2.8.2)

Übergabe für den nächsten Agenten (Codex). Verbindliche Regeln stehen in [CLAUDE.md](CLAUDE.md) und [AGENT_GUIDE.md](AGENT_GUIDE.md) (Abschnitt 2 „Tabus“). Diese Datei fasst den Stand zusammen und nennt, was offen ist.

## Update 2.9.6 · 2026-12-31

Seit 2.9.6 nutzt der Batterie-Manager bei Ausfall von powercfg die Windows-Runtime, ersatzweise WMI, und einen lokalen HTML-Kurzbericht. Windows-Dienste bleiben unverändert.

## Update 2.9.4 · 2026-12-30

KI-Profilscan mit App-Filter und Modellkopien. Pfadwechsel für Ollama und Hugging Face mit Rücksetzen, für LM Studio manuell. Siehe [Speicherverwaltung](docs/storage.md).

## Update 2.9.3 · 2026-12-30

Verlagerung und Rücksetzen für die Standardpfade von Gradle, Cargo, Rustup, npm und pip. Schutzregeln und Einschränkungen stehen in [docs/storage.md](docs/storage.md).

## Update 2.9.2 · 2026-12-30

Automatische Verlagerung für den pip-Standardcache mit Rücksetzen der Benutzerumgebung. Die übrigen Anwendungen bleiben in der manuellen Zielprüfung. Details in [docs/storage.md](docs/storage.md).

## Update 2.9.1 · 2026-12-30

Die Quarantäne für npm-Protokolle unterstützt jetzt Kopien zwischen lokalen NTFS-Laufwerken mit SHA-256-Prüfung.

## Update 2.9.0 · 2026-12-30

Neue Speicherbereiche im Cleanup Center. Implementierungsstand, Prüfgrenzen und nächste Schritte stehen in [docs/storage.md](docs/storage.md). Der folgende Bestandsbericht beschreibt 2.8.2.

## 1. Zweck

M-Toolbox ist eine Windows-11-Desktop-App (Electron) für Wartung, Diagnose, Reparatur und Optimierung. Alles läuft lokal über Bordmittel: PowerShell, WMI/CIM, ACPI, winget, pnputil, powercfg, Registry (nur HKCU).

Module: Dashboard, Software Center (winget), Backup & Migration (`.mtoolbox`-Archive inkl. Treiber-Export), Batterie-Manager, Cleanup Center + Bloatware, Repair Center, Tweaks, Advanced Tools (Autostart + Hosts-Editor), Settings, Desktop Mini-HUD, Tray. Oberfläche zweisprachig (de/en).

**Grundsatz:** keine erfundenen Werte und keine Fake-Erfolge. Wenn etwas Adminrechte braucht oder fehlschlägt, zeigt die App das an. Ist ein Wert unbekannt, steht dort „unbekannt“.

## 2. Stack und wichtigste Abhängigkeiten

- Electron 34, Node 22 (CI), TypeScript 5.7
- React 18, Tailwind CSS 3, lucide-react (Icons)
- Vite 6 mit `vite-plugin-electron` / `vite-plugin-electron-renderer`
- `better-sqlite3` (natives Modul, `postinstall` baut es per `electron-rebuild` neu). Nur noch die Tabelle `activity_log` wird genutzt.
- electron-builder 25 (NSIS-Setup + Portable, Konfiguration in `electron-builder.json5`)
- Tests: der eingebaute `node:test`-Runner, kein Framework. Die Tests transpilieren die echten `.ts`-Quellen zur Laufzeit mit `typescript.transpileModule`.

## 3. Starten, bauen, testen

Läuft nur unter Windows. Einige Funktionen brauchen Adminrechte (SFC, DISM, Hosts, Update-Cache) und fragen per UAC nach.

```powershell
npm ci                       # installiert und baut better-sqlite3 für Electron neu
npm run dev                  # oder dev.cmd (setzt ELECTRON_RUN_AS_NODE zurück)
npm run typecheck            # tsc für Renderer + Node-Config
npm test                     # node --test tests/**/*.test.mjs (aktuell 54 grün)
npm run build:renderer       # nur Vite-Build
npm run build:setup          # NSIS-Installer nach release/
npm run build:portable       # Portable-EXE nach release/
```

- Ist Node portabel installiert, zuerst `$env:Path = "$env:LOCALAPPDATA\Programs\NodeJS;" + $env:Path` setzen (siehe AGENT_GUIDE, Tabu 2).
- `ELECTRON_RUN_AS_NODE` darf beim Start nicht gesetzt sein. `vite.config.ts` entfernt die Variable ohnehin.
- **Release:** Ein Git-Tag `vX.Y.Z` startet `.github/workflows/release.yml` (baut und erstellt das GitHub-Release). Tags nur auf ausdrückliche Anweisung setzen. `release.cmd` / `release.ps1` machen Bump, Tag und Build interaktiv.
- **CI:** `.github/workflows/build.yml` führt bei jedem Push Typecheck, Build und `electron-builder --win dir` aus, aber **nicht `npm test`**.

## 4. Ordnerstruktur

```text
src/main/            Electron-Main-Prozess
  index.ts           Fenster, App-Lifecycle, EPIPE-Schutz
  ipc/index.ts       registriert alle IPC-Handler (zentrale Stelle)
  services/          Systemlogik, ein Service pro Modul (Singletons)
    powershell.service.ts         PowerShell ausführen, psQuote() für sicheres Zitieren
    powershell-worker.service.ts  persistenter PS-Prozess mit Warteschlange (für Telemetrie)
    telemetry.service.ts          Live-Metriken (Scheduler, nur wenn ein Fenster sie braucht)
    tray.service.ts / widget.service.ts   Tray und Mini-HUD-Fenster
  utils/             reine Helfer mit Tests: hosts.ts, ps-safe.ts (isSafePsArg),
                     startup-approved.ts, external-url.ts, exec.ts
  scripts/           Get-SystemInfo.ps1
src/preload/index.ts ContextBridge: window.mToolbox.* (typisiert)
src/shared/          IPC_CHANNELS (channels.ts), Typen, format-Helfer
src/renderer/src/    React-UI: pages/ (ein Modul pro Seite), hooks/ (useX pro Modul),
                     components/ui, components/layout, i18n/ (de.ts, en.ts müssen dieselben Keys haben)
tests/               *.test.mjs (node:test)
docs/                Analyseberichte (Telemetrie, Akku), Screenshots
.github/workflows/   build.yml (Push), release.yml (Tag v*)
release/, dist/, dist-electron/   Build-Ausgaben (gitignored)
```

Eine neue Funktion zieht sich so durch: Service → `ipc/index.ts` → `shared/channels.ts` → `preload/index.ts` → Hook → Page → beide Locale-Dateien.

## 5. Bisherige Schritte und Entscheidungen

- **v1.x:** Grundmodule (Dashboard, Software Center mit kuratiertem winget-Katalog von 88 Paketen, Cleanup, Repair, Tweaks, Advanced, Settings).
- **v2.0–2.2:** Reinstall-Assistent und Backup zu „Backup & Migration“ zusammengelegt (ein Archivformat `.mtoolbox` statt zweier Wege). Batterie-Manager dazu.
- **v2.3–2.4:** Watt-Monitoring über ACPI (`root/wmi:BatteryStatus`), Desktop Mini-HUD.
- **Performance-Umbau (P1–P6, B1–B5):** Pro Messung einen PowerShell-Prozess zu starten kostete spürbar CPU und Akku. Deshalb gibt es jetzt einen persistenten PowerShell-Worker mit serieller Queue, Backoff und Idle-Shutdown, `netstat -e` für Netzwerk und persistentes `nvidia-smi`. Polling läuft nur, solange ein sichtbares Fenster die Metriken braucht, und pausiert bei Minimierung oder Sperre. Akku-Polling nie unter 5–8 s (Tabu 5). Details: `docs/TELEMETRY_OPTIMIZATION_REPORT.md`.
- **v2.6:** Close-to-Tray (TrayService), GPU-Hardwarebeschleunigung als Einstellung (Standard aus, spart Strom bei Optimus-Laptops).
- **v2.7:** komplette Zweisprachigkeit (de/en) inkl. Main-Prozess-Dialoge und Tray, ErrorBoundary gegen weiße Seiten.
- **v2.7.x:** Autostart-Einträge werden wie im Task-Manager über `StartupApproved` an- und ausgeschaltet statt gelöscht. `shell.openExternal` nur für sichere Protokolle. winget-Aufrufe laufen nacheinander, weil winget parallele Aufrufe nicht verträgt.
- **v2.8.0 – Aufräumen:** Module entfernt, die Windows besser kann oder deren Zahlen geschätzt waren (siehe Abschnitt 6). Begründung: lieber weniger Funktionen, die dafür stimmen.
- **v2.8.1:** Sicherheitsfix. Werte aus Backup-/Reinstall-Dateien landeten in `"…"`-PowerShell-Strings, `$(...)` konnte Code ausführen. Lösung: `psQuote()` (Single-Quote-Literal), Schriftdateien nur per `path.basename` in den Fonts-Ordner.
- **v2.8.2 (dieser Stand):** zusätzlich zur Zitierung Validierung an der Vertrauensgrenze (`isSafePsArg`, Explorer-Werte nur `\w+`/Ganzzahl, Fonts nur `.ttf/.otf`). Dazu: Hosts-Editor übernimmt Änderungen in die bestehende Datei statt sie neu zu schreiben (Kommentare bleiben), Reinstall prüft Exit-Codes, Tweaks lesen ihren Wert zurück, Dashboard ohne erfundene Werte, Repair nutzt den echten Exit-Code des erhöhten Prozesses.
  - Dieser Commit war lokal entstanden und lief parallel zu 2.8.1. Beim Rebase wurden beide Fixes kombiniert (Validierung **und** Zitierung). Der Test in `tests/winget-queue.test.mjs` prüft das Zitieren jetzt mit einer ID, die die Validierung passiert.
- **Arbeitsweise (CLAUDE.md):** direkt auf `main`. Jeder Code-Commit bekommt einen eigenen Versionssprung (`npm version X.Y.Z --no-git-tag-version`) und einen CHANGELOG-Eintrag (deutsch). Reine Doku-/CI-Commits bekommen keinen.

## 6. Verworfen bzw. nicht funktioniert

- **Entfernte Module (v2.8.0):** RAM Guardian (geschätzter Health-Score, „RAM-Bereinigung“, die nur Temp-Dateien löschte), Netzwerk-Toolkit (Ping-Matrix, DNS-Benchmark, Portscanner; DNS-Flush, Winsock und IP-Renew blieben im Repair Center), Driver-Center-UI (Inventar und Export blieben für Backup), Gaming-Master-Modus (doppelte Einzel-Tweaks, stoppte Windows Search), Drain-Inspektor mit „App beenden“ und Alerts, Tools-Launcher (regedit, God Mode), DISM ScanHealth, AppX-Neuregistrierung (machte Apps öfter kaputt als heil), RAM-Clean-Button im HUD. Die alte `ram_history`-Tabelle wird beim Start gelöscht.
- **Energie-Schnellprofile (Eco/Ausbalanciert/Höchstleistung):** entfernt. Auf Modern-Standby-Laptops aktivierten sie Pläne, die Windows absichtlich versteckt, und überschrieben Display-Timeouts. Ersatz: ein Button, der den Windows-Energiemodus öffnet (`ms-settings:powersleep`).
- **framer-motion:** entfernt (ungenutzt, Gewicht).
- **Release-Pipeline:** electron-builder hat auf Tags selbst veröffentlichen wollen und ist ohne `GH_TOKEN` gescheitert, dadurch fehlten die Releases für v2.7.4 und v2.8.0. Lösung: `--publish never`, veröffentlicht wird per `gh release create`. Außerdem hat ein UTF-8-BOM in `package.json` (aus PowerShell geschrieben) electron-builder gebrochen, deshalb `package.json` immer ohne BOM schreiben.
- **Vite und subst-Laufwerk:** Mit einfachem `__dirname` hat Vite rohes TSX ausgeliefert. Deshalb `fs.realpathSync.native` beibehalten (Tabu 1).
- **PowerShell-Streams:** EPIPE-Fehler. Gelöst mit `stdio: 'ignore'` für nicht genutzte Streams; `src/main/index.ts` fängt übrige EPIPE-Fehler ab.

## 7. Offene Probleme und nächste Schritte

1. **`npm test` in CI aufnehmen** (`build.yml` nach dem Typecheck). Bisher laufen die Tests nur lokal.
2. **CHANGELOG-Lücke:** Einträge für 2.6.0 bis 2.8.0 fehlen (auf 2.8.1 folgt direkt 2.5.0). Aus `git log v2.5.0..v2.8.0` nachtragen.
3. **AGENT_GUIDE.md ist teilweise veraltet:** Die Ordnerstruktur in Abschnitt 5 listet entfernte Dateien (`useDriver`, `useNetwork`, `useRamGuardian`, `usePerformance`, `DriverPage`, `NetworkPage`, `RAMGuardianPage`), der Stack nennt noch Framer Motion. Die IPC-Liste in Abschnitt 6 gegen `src/preload/index.ts` abgleichen.
4. **ROADMAP.md:** „Mehrsprachige Oberfläche“ ist erledigt (v2.7), steht aber noch unter „Future Ideas“. „Automatisierte Tests für Parser“ ist teilweise erledigt.
5. **Release 2.8.2 nicht getaggt:** Version und CHANGELOG stehen auf 2.8.2, aber es gibt noch kein Tag und kein GitHub-Release (Tag nur auf Anweisung des Nutzers).
6. **Electron 34 ist alt.** Ein Update auf eine aktuelle Major-Version braucht einen Rebuild von `better-sqlite3` und einen manuellen Test von Tray, HUD-Fenster und Preload.
7. **Manuell nicht verifiziert:** Die Änderungen aus 2.8.2 (Hosts-Speichern mit UAC, Backup-Restore mit Fonts/Explorer-Werten, Reinstall-Treiberexport) sind nur per Unit-Test und Typecheck abgedeckt, nicht in der laufenden App getestet. Das sollte vor einem Release jemand auf einem echten Windows-11-System durchklicken.
8. Aus der Roadmap geplant: Filter/Sortierung im Software Center, mehrere Backup-Profile.
