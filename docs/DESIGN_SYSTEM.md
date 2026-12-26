# Designsystem

Leitbild: ein ruhiger, gut sortierter Vorratsschrank. Die Oberfläche tritt zurück, Farbe bedeutet immer etwas.

## Farben

Definiert in `frontend/src/styles.css` als Variablen für hell und dunkel. Komponenten verwenden nur diese Namen, nie feste Farbwerte.

| Rolle | Hell | Dunkel | Verwendung |
|---|---|---|---|
| `bg`, `surface`, `sunken` | #f4f6f5, #ffffff, #e9eeec | #0e1311, #161d1a, #1f2824 | Seite, Karte, vertiefte Fläche |
| `ink`, `muted`, `faint` | #13201b, #46554f, #5d6c66 | #ebf1ee, #b4c1bb, #93a29b | Text in drei Stufen |
| `accent` | #0f5c4a | #55c5a4 | wichtigste Aktion, Auswahl |
| `fresh` | #28714f | #6fcfa0 | haltbar |
| `soon` | #8f5700 | #f0b955 | bald fällig |
| `expired` | #a63c0a | #f59a6c | Mindesthaltbarkeitsdatum überschritten, prüfen |
| `unsafe` | #a81b28 | #ff929b | Verbrauchsdatum überschritten, nicht verzehren |
| `frozen` | #1c608f | #86c2ec | eingefroren |

`expired` und `unsafe` unterscheiden sich bewusst in Farbe, Symbol und Text. Kein Zustand wird allein durch Farbe vermittelt.

## Schrift

Hanken Grotesk, lokal ausgeliefert. Überschriften in 700, Beschriftungen in 600, Fließtext in 400. Zahlen in Tabellen und Mengen stehen auf fester Breite (Klasse `num`).

## Wiederkehrende Elemente

- **Frischeband:** schmaler Balken unter jeder Charge, dessen Länge und Farbe die verbleibende Zeit zeigen. Der Text daneben sagt dasselbe in Worten.
- **Karte mit Haarlinie:** Gruppen entstehen durch Linien, nicht durch Schatten. Schatten tragen nur schwebende Flächen.
- **Blatt und Dialog:** auf dem Telefon von unten mit Ziehgriff, ab 768 px als zentrierter Dialog. Die Hauptaktion steht immer unten und bleibt sichtbar.
- **Mengenregler:** minus, Zahl, plus. Ein Tippen auf die Zahl öffnet die genaue Eingabe.

## Verhalten

- Bedienflächen auf Touchgeräten mindestens 44 × 44 px. Dichte Tabellen am Desktop dürfen kleiner sein.
- Jede Buchung bestätigt sich mit einer Meldung samt „Rückgängig“.
- Rückfragen gibt es nur bei Schritten, die sich nicht zurücknehmen lassen.
- Bewegung dauert höchstens 250 ms und entfällt bei reduzierter Bewegung.
- Telefon: Leiste unten mit dem Scanner in der Mitte. Ab 1024 px: Seitenleiste.

## Sprache

Aktive, kurze Sätze in der Du-Form. Schaltflächen nennen das Ergebnis („3 Stück einbuchen“). Fehlermeldungen sagen, was passiert ist und was hilft.

## Barrierefreiheit

Ziel ist WCAG 2.2 AA. Jede Ansicht wird in hell und dunkel automatisch geprüft (`tests/e2e/ansichten.spec.ts`). Diagramme haben immer eine Tabellenansicht.
