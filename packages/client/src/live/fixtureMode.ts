/**
 * Fixture mode: the new path runs only behind
 * `?source=fixture&fixture=<name>`, the name of a bundled fixture file. It is an opt-in
 * for development and tests: the pages run on a synthetic event without a service; the live site
 * never uses it by itself.
 */
const FIXTURES = import.meta.glob<unknown>('../fixture/fixtures/*.json', { import: 'default' });

/** The fixture the address asks for; `null` = no fixture: the live service. */
export function fixtureName(search: string): string | null {
  const params = new URLSearchParams(search);
  if (params.get('source') !== 'fixture') return null;
  const name = params.get('fixture');
  return name ? name : null;
}

/** The bundled fixture of that name, read on demand; `null` = none such. */
export async function loadFixture(name: string): Promise<unknown | null> {
  const load = FIXTURES[`../fixture/fixtures/${name}.json`];
  return load ? load() : null;
}
