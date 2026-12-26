# Sicherheit

## Zugang

| Maßnahme | Umsetzung |
|---|---|
| Passwörter | Argon2id, mindestens 12 Zeichen, Begrenzung der Versuche je Adresse und je Konto |
| Passkeys | WebAuthn mit Nutzerprüfung, an die Domain gebunden |
| Single Sign-on | OpenID Connect mit PKCE, State und Nonce; optional |
| Sitzungen | zufälliges Token im `__Host-`-Cookie (HttpOnly, Secure, SameSite=Lax), gespeichert nur als Prüfsumme, einzeln beendbar |
| CSRF | Pflichtkopfzeile und Prüfung der Herkunft bei jeder Änderung |
| Ersteinrichtung | nur mit dem Token aus der `.env`, danach dauerhaft geschlossen |
| Passwort vergessen | Einmallink durch eine Person mit Verwaltungsrechten, 72 Stunden gültig |

## Rollen

| Rolle | Darf |
|---|---|
| Verwaltung | alles, auch Nutzer, KI, Drucker, Protokoll |
| Mitglied | Bestand, Einkauf, Rezepte, Gegenstände bearbeiten |
| Nur ansehen | lesen |

Wer einen Haushalt verwaltet, kann Konten sperren und Passwörter zurücksetzen, aber nur, wenn die Person keinem anderen, fremd verwalteten Haushalt angehört. So lässt sich über eine Einladung kein fremdes Konto übernehmen.

## Anwendung

- **Trennung der Haushalte:** Filter in der Datenbankschicht, eigene Tests versuchen gezielt fremde Zugriffe auf alle Bereiche.
- **Eingaben:** Prüfung durch Schemata, Datenbankzugriffe nur parametrisiert.
- **Dateien:** Bilder werden vollständig neu kodiert und verlieren dabei Aufnahmeort und eingebettete Inhalte. PDFs werden geprüft und nur isoliert ausgeliefert. Grenze 15 MB.
- **Ausgehende Abrufe:** Rezeptimport und Webhooks erreichen keine privaten Netze, auch nicht über Umleitungen oder DNS-Tricks.
- **Browser:** strenge Content Security Policy, keine fremden Skripte, Schriften oder Zählpixel.
- **Geheimnisse:** API-Schlüssel verschlüsselt in der Datenbank, Schlüssel dazu in der `.env`. In Protokollen stehen weder Tokens noch Suchbegriffe.
- **Protokoll:** Änderungen an Nutzern, Einstellungen, Zugängen und Beständen mit Person, Zeit und Quelle.

- **Personenprofile:** Alter, Geschlecht und Allergien sehen nur Mitglieder mit Schreibrecht. Sie stehen weder im Protokoll noch in den allgemeinen Haushaltsdaten.

## Betrieb

- Container ohne Root-Rechte, ohne zusätzliche Linux-Fähigkeiten und mit schreibgeschütztem Dateisystem; begrenzter Speicher. Einzige Ausnahme ist PostgreSQL, das beim Start kurz Root-Rechte zum Einrichten des Datenverzeichnisses braucht.
- Datenbank nur im internen Netz, die Anwendung nutzt ein Konto ohne Administratorrechte.
- Der optionale Deploy-Schlüssel für Unraid gilt nur aus festgelegten Netzen und kann ausschließlich `inventra-deploy` aufrufen: Version wechseln, zurückkehren, starten, anhalten, Status, Protokolle, Backup. Eigene Dateien überträgt er nicht. Eine neue Compose-Datei kommt nur aus dem Image der gewählten Version und wird erst nach einer Prüfung gegen eine Positivliste übernommen: das eigene Image, eigene Verzeichnisse, eigene Netze, keine Ports, keine zusätzlichen Rechte. `.env`, die Prüfung selbst und andere Container bleiben unerreichbar.
- Das Image kommt aus der GitHub Container Registry des Projekts. Wer dort oder im Repository schreiben darf, bestimmt den Code auf allen Installationen, die `stable` folgen. Das GitHub-Konto braucht deshalb eine Zwei-Faktor-Anmeldung. Wer unabhängig bleiben will, legt eine feste Version fest oder baut selbst.

## Bekannte Punkte

| Punkt | Bewertung |
|---|---|
| CVE-2026-137940 in Pillow 13.0.0 (Absturz in `ImageMath`), noch keine korrigierte Version | nicht ausnutzbar, Inventra verwendet `ImageMath` nicht. Nach Erscheinen einer neuen Version aktualisieren. |
| `style-src 'unsafe-inline'` | nötig für die Bibliotheken der Oberfläche (Positionen von Menüs). Skripte bleiben streng beschränkt. |
| Ein Prozess hält die schnelle Begrenzung im Speicher | Anmeldeversuche werden unabhängig davon in der Datenbank gezählt |

## Prüfen und melden

`uv run pip-audit` und `npm audit` vor jeder Version. Sicherheitslücken bitte vertraulich melden, siehe [SECURITY.md](../SECURITY.md).
