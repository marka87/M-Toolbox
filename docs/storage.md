# Speicherverwaltung ab 2.9.0

## Verwendung

Im Cleanup Center unter **Speicheranalyse** einen lokalen Ordner oder ein festes Laufwerk wählen. Der Pfeil öffnet den Zweig, der Ordnername wechselt in den Ordner. Ein Klick in die Zeile zeigt Pfad, Herkunft und Hinweise. Die Suche umfasst den ganzen Scan. Ein neuer Scan ersetzt die Ansicht, auch wenn nur ein Unterordner neu erfasst wird.

**KI-Speicher scannen** erfasst die bekannten Ordner im Benutzerprofil anhand von Dateimetadaten. Die Tiefenanalyse lässt sich nach Anwendung filtern. Abweichende Speicherorte bei Bedarf einzeln scannen. Chats, Anmeldedaten, virtuelle Datenträger und Laufzeitkomponenten bleiben schreibgeschützt.

Für Ollama und Hugging Face kann die App die Standardordner für Modelle bzw. den Hub-Cache kopieren, prüfen und anschließend OLLAMA_MODELS bzw. HF_HUB_CACHE umstellen. Die Anmeldung bleibt am bisherigen Ort. Verknüpfungen und erkannte Zugangsdaten blockieren die Kopie. Rücksetzen stellt den bisherigen Pfad wieder her. Bei LM Studio nach geprüfter Kopie den Ordner unter „My Models“ manuell wechseln. Danach Anwendung neu starten und das Laden prüfen. Die Originale bleiben erhalten, sodass der Vorgang selbst keinen Platz freigibt.

**Tiefenanalyse** zeigt Regeltreffer und Wechsel der Zuordnung. Die lokale Tabelle in `storage-rules.cjs` (Version 2) enthält unter anderem Gradle, Android, Maven, npm, pnpm, Yarn, Electron, pip, Cargo, Rustup, NuGet, IDEs, Docker, WSL, Claude, Codex, ChatGPT, Ollama, LM Studio, Hugging Face und Windows-Systempfade. Die Einstufung ist ein Hinweis. Ein fehlender Registrierungseintrag belegt keine Deinstallation. Ein Deinstallationsprotokoll in einem App-Verzeichnis ohne erkennbare Zuordnung kann auf Reste hinweisen. Einstellungen, portable Programme und gemeinsam genutzte Komponenten können weiterhin benötigt werden.

**Speicher verlagern** nennt erkannte Standardpfade, einzelne Umgebungsvariablen und Zielvorschläge. Einen leeren Zielordner wählen und Platz sowie Prozesshinweise prüfen. Der Vergleich nutzt die logische Größe. Bei übersprungenen Dateien ist sie unvollständig. Automatisch umstellbar sind die Standardordner von Gradle, Cargo, Rustup, npm und pip. Alle übrigen Anwendungen werden manuell verlagert. Für eine manuelle Migration den bisherigen Wert sichern, die Anwendung schließen, kopieren, Inhalte vergleichen und den Pfad über die jeweilige Anwendung ändern. Beim Test das Original behalten. Bei Fehlern den alten Wert wiederherstellen und die Anwendung neu starten. Ein laufender Prozess kann unerkannt bleiben.

**Speicherverlauf** speichert pro Scan Wurzel, Zeit, Kapazität, freien Platz, Summen und bis zu 100 große Verzeichnisse und Anwendungsgruppen in der lokalen SQLite-Datenbank. Verglichen werden gemeinsame Einträge gleicher Wurzeln. Die App-Namen sind Schätzungen aus Pfaden und Inventar. Optional misst die laufende App alle 1, 6 oder 24 Stunden ausschließlich die Kapazität zuvor gescannter Laufwerke. Standardmäßig aus. Je Ereignisart bleiben 90 Einträge.

## Automatische Verlagerung

| Werkzeug | Standardordner | Benutzervariable | Optional freigebbar |
|---|---|---|---|
| Gradle | `%USERPROFILE%\.gradle` | `GRADLE_USER_HOME` | Artefakte in `modules-2\files-2.1` mit passender Prüfsumme im Pfad |
| Cargo | `%USERPROFILE%\.cargo` | `CARGO_HOME` | crates.io-Archive mit passender Prüfsumme im lokalen Index |
| Rustup | `%USERPROFILE%\.rustup` | `RUSTUP_HOME` | Verifizierte Dateien unter `downloads`. Installierte Toolchains bleiben erhalten. |
| npm | `%LOCALAPPDATA%\npm-cache` | `NPM_CONFIG_CACHE` | Inhaltsdateien mit passender SHA-512-Prüfsumme im npm-Cache |
| pip | `%LOCALAPPDATA%\pip\Cache` | `PIP_CACHE_DIR` | Erkannte HTTP-Metadaten unter `http-v2` und zugehörige Nutzdaten |

1. Werkzeug, zugehörige IDEs und Hintergrundprozesse schließen. In **Speicher verlagern** den Standardordner oder dessen übergeordnetes Verzeichnis scannen.
2. Zeile wählen und einen leeren, privaten Ordner auf einem lokalen NTFS-Laufwerk prüfen. Für Gradle, Cargo, Rustup und npm entsteht darin ein privater Unterordner mit dem Werkzeugnamen. pip nutzt den gewählten Ordner direkt. Quelle, Ziel und Größe vor dem Bestätigen prüfen. Ein Benutzerverzeichnis kann Programme, Einstellungen und Zugangsdaten enthalten.
3. Der Worker kopiert ohne Überschreiben und vergleicht Datei- und Ordnerlisten, Größen und SHA-256. Hardlinks werden als unabhängige Dateien kopiert. Das Ziel kann mehr Platz benötigen. Erst nach der Prüfung setzt die App die bislang unbelegte Benutzervariable. Neue Terminals und IDEs öffnen und die Einstellung prüfen, beispielsweise mit `npm config get cache`, `rustup show home` oder `python -m pip cache dir`. Projektspezifische Einstellungen können Vorrang haben.
4. Zum Freigeben in der jeweiligen Werkzeugzeile die Dateiliste prüfen und separat bestätigen. Das Programm gleicht den Bestand erneut ab. Änderungen können die Freigabe blockieren. Nur die in der Tabelle bezeichneten Downloads sind vorgesehen. Hardlinks, Programme, Konfigurationen und Zugangsdaten werden nicht zur Löschung angeboten. Je nach Bestand entsteht zunächst kein Platzgewinn.
5. **Benutzerpfad zurücksetzen** entfernt die von der App gesetzte Variable, solange sie noch auf das gleiche Ziel verweist. Beide Verzeichnisse bleiben erhalten. Spätere Änderungen werden nicht zurückkopiert. Bereits entfernte Downloads müssen gegebenenfalls neu geladen werden.

**Cargo** installiert neue Programme künftig im neuen `bin`-Ordner. Die App ändert den Windows-`PATH` nicht. Den alten `bin`-Ordner für bestehende Aufrufe behalten und bei Bedarf die Suchreihenfolge anpassen.

Bei einem Abbruch können Teilkopien verbleiben. Nach unterbrochener Freigabe beide Pfade prüfen. Der jeweils letzte Vorgang bleibt pro Werkzeug über SQLite auch nach einem Neustart erreichbar. Bei gesperrten Dateien, Reparse Points, alternativen Datenströmen, unbekannten Einträgen auf der obersten Ebene oder nicht unterstützten Pfaden kann die Migration abgelehnt werden.

## Bereinigen

Nur alte npm-Debugprotokolle im Standardverzeichnis unter LOCALAPPDATA sind im neuen Modul auswählbar. Auswahl bis 100 Dateien. Vor dem Ausführen Pfade und Folgen im nativen Dialog prüfen. Die Anwendung prüft Pfad, Mindestalter von 30 Tagen, Dateikennung, Änderungszeit, Linkzahl, exklusiven Zugriff und npm-Kopfzeile. Laufende node- oder npm-Prozesse blockieren die Aktion. Der gemessene Unterschied des freien Platzes kann auch andere Schreibvorgänge enthalten.

Für die Quarantäne einen privaten Ordner wählen. Auf demselben Laufwerk bleibt der belegte Platz gleich. Zwischen lokalen NTFS-Laufwerken prüft die App freien Platz, Inhalt (SHA-256), Größe und Änderungszeit. Die Kopie erhält private Zugriffsrechte für den aktuellen Nutzer. Die App entfernt die Quelle erst nach Bestätigung des Manifest-Eintrags und erfolgreicher Übernahme der Kopie. Dateien mit zusätzlichen Datenströmen, Verschlüsselung oder nicht unterstützten Attributen werden beim Kopieren übersprungen. Bei einem Abbruch können eine private .partial-Datei oder zwei Kopien verbleiben. Das SQLite-Manifest enthält beide Pfade und Dateimetadaten. Unter **Speicherverlauf** einzeln zurückholen oder endgültig löschen. Die Frist markiert Einträge zur Durchsicht. Es gibt keine automatische Löschung. Bei Unterbrechung beide Pfade prüfen. Existierende Ziele werden nicht überschrieben. Nach externer Änderung kann eine manuelle Wiederherstellung nötig sein.

Die bisherige Kategorienbereinigung einschließlich Papierkorb und Windows Update bleibt separat. Ihre Vorschau ist kategoriebasiert und verwendet logische Größen. Für sie gelten die neue Einzeldateiprüfung, Quarantäne und Verlaufserfassung nicht. Nur bewusst ausgewählte Kategorien ausführen.

## Technik und offene Punkte

- Electron Main prüft IPC, öffnet native Dialoge und speichert Ergebnisse. Ein Worker hält den Scan im RAM und liefert Seiten zu 100 Einträgen. Windows PowerShell lädt den mitgelieferten C#-Code mit Add-Type. Kein zusätzlicher Compiler im Build. Einschränkungen durch Anwendungsrichtlinien sind möglich.
- Win32-Verzeichnisabfragen und Metadatenhandles ohne Datenzugriff. Reparse Points, Offline- und Recall-Attribute werden übersprungen. Die Belegung stammt aus FileStandardInfo bzw. FileCompressionInfo. Hardlinks zählen physisch beim ersten Fund. Logische Größen zählen pro Name. NTFS-Metadaten, alternative Datenströme und nicht lesbare Einträge fehlen. Die Summe kann vom Laufwerksverbrauch abweichen.
- Bei einer Million Einträgen endet die Analyse als Teilscan ohne Speicherung und Bereinigung. Tiefengrenze 512. Kein direktes MFT-Lesen oder Rust-Helfer. Vor einem Wechsel Bedarf, Speicherverbrauch und Laufzeit auf großen Volumes messen. MFT-Zugriff würde zusätzliche Berechtigungen und NTFS-spezifische Verarbeitung erfordern.
- Inventar aus Uninstall, App Paths, Autostart, AppX, Prozessen, Diensten und Aufgaben. Quellen können unvollständig sein. Keine digitale Signaturprüfung oder verlässliche Erkennung veralteter Toolchains.
- Optionaler SHA-256-Vergleich nach Größe für bis zu 50.000 Kandidaten in Standardordnern des Profils. Nur ausgewählte Bild-, Video-, Audioformate und PDF. Keine Löschaktion für Duplikate.
- Offen bleiben automatische Migration weiterer Anwendungen, breitere Bereinigungsregeln, einheitliche Vorschau der Altaktionen und Tests mit echten Cloud-Platzhaltern, alternativen Shells, Skalierung und eingeschränkten Konten.
- Tests mit `node --test tests/storage.test.mjs tests/pip-migration.test.mjs tests/tool-migration.test.mjs tests/ai-storage.test.mjs` unter Windows. Schreibtests ausschließlich in temporären Testordnern.
