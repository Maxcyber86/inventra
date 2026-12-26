import type { APIRequestContext } from '@playwright/test'

export type Path = string | ((r: APIRequestContext) => Promise<string>)
const first = (list: string, to: string) => async (r: APIRequestContext) => {
  const data = await (await r.get(`/api/v1${list}`)).json()
  return to.replace(':id', (data.items ?? data.templates ?? data)[0].id as string)
}
const milk = first('/products?q=Vollmilch', '/inventar/:id'), curry = first('/recipes?q=Spaghetti', '/rezepte/:id'), coffee = first('/items?q=Kaffee', '/gegenstaende/:id')

export const PAGES: [string, Path][] = [
  ['Übersicht', '/'], ['Inventar', '/inventar'], ['Lebensmittel', '/lebensmittel'], ['Lagerorte', '/lagerorte'], ['Scannen', '/scan'], ['Wareneingang', '/wareneingang'], ['Einkaufen', '/einkaufen'],
  ['Rezepte', '/rezepte'], ['Essensplan', '/essensplan'], ['Etiketten', '/etiketten'], ['Analysen', '/analysen'], ['Assistent', '/assistent'], ['Automatisierungen', '/automatisierungen'], ['Gegenstände', '/gegenstaende'],
  ['Mitteilungen', '/mitteilungen'], ['Freigaben', '/freigaben'], ['Verwaltung', '/verwaltung'], ['Konto', '/einstellungen/konto'], ['Darstellung', '/einstellungen/darstellung'], ['Mitteilungen einstellen', '/einstellungen/mitteilungen'],
  ['Haushalt', '/einstellungen/haushalt'], ['Nutzer und Rechte', '/einstellungen/mitglieder'], ['Kategorien', '/einstellungen/kategorien'], ['Nummernkreise', '/einstellungen/nummernkreise'], ['Drucker', '/einstellungen/drucker'],
  ['KI', '/einstellungen/ki'], ['Zugriff', '/einstellungen/zugriff'], ['Daten', '/einstellungen/daten'], ['System', '/einstellungen/system'], ['API-Dokumentation', '/api-doku'],
  ['Produkt', first('/products?q=Vollmilch', '/inventar/:id')], ['Gegenstand', first('/items?q=Kaffee', '/gegenstaende/:id')], ['Rezept', first('/recipes?q=Spaghetti', '/rezepte/:id')],
  ['Etikett gestalten', first('/labels/templates', '/etiketten/vorlage/:id')],
]

/** Dialoge mit ihrem Weg dorthin: Seite und die nacheinander gedrückten Schaltflächen. */
export const DIALOGS: [string, Path, (string | RegExp)[]][] = [
  ['Neues Produkt', '/inventar?neu=1', []], ['Neues Produkt, alles offen', '/inventar?neu=1', ['Mindestbestand, Haltbarkeitsregeln und mehr']],
  ['Produkt bearbeiten', milk, ['Produkt bearbeiten', 'Bearbeiten']], ['Barcodes', milk, ['Produkt bearbeiten', 'Barcodes und Gebinde']], ['Nährwerte', milk, [/^Nährwerte (erfassen|bearbeiten)$/]], ['Lebensmittel suchen', milk, [/^Nährwerte (erfassen|bearbeiten)$/, /Lebensmittel (suchen|wählen)/]],
  ['Einbuchen', milk, ['Einbuchen']], ['Verbrauchen', milk, ['Verbrauchen']], ['Etiketten', milk, ['Etiketten']], ['Rezept bearbeiten', curry, ['Rezept bearbeiten', 'Bearbeiten']], ['Kochen', curry, ['Gekocht, Verbrauch buchen']], ['Einplanen', curry, ['Einplanen']], ['Kochansicht', curry, ['Kochansicht']],
  ['Neues Rezept', '/rezepte?neu=1', []], ['Woche planen', '/essensplan?planen=1', []], ['Personen', '/essensplan', ['Personen']], ['Person hinzufügen', '/essensplan', ['Personen', 'Person hinzufügen']], ['Gegenstand', coffee, [/bearbeiten/]], ['Neuer Gegenstand', '/gegenstaende?neu=1', []],
  ['Neuer Lagerort', '/lagerorte', ['Neuer Lagerort']], ['Neue Regel', '/automatisierungen', ['Neue Regel']], ['Kategorie', '/einstellungen/kategorien', ['Kategorie hinzufügen']], ['Nummernkreis', '/einstellungen/nummernkreise', ['Nummernkreis hinzufügen']],
  ['Person im Haushalt', '/einstellungen/mitglieder?neu=1', []], ['Einladung', '/einstellungen/mitglieder?einladen=1', []], ['Token', '/einstellungen/zugriff', ['Token erzeugen']], ['Suche', '/', [/^Suchen/]],
]
