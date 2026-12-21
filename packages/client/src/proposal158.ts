/**
 * Visual proposal for #158 (this branch only, never on main): three switches in the address,
 * `?gates=a|b`, `?run2=a|b`, `?type=1|2`. Each sets a data attribute on <html>; proposal158.css
 * imitates the look with client CSS. Without a switch the site is today's.
 */
const ALLOWED: Record<string, readonly string[]> = {
  gates: ['a', 'b'],
  run2: ['a', 'b'],
  type: ['1', '2'],
};

export function applyProposal158(search: string, root: HTMLElement = document.documentElement): void {
  const params = new URLSearchParams(search);
  for (const [name, values] of Object.entries(ALLOWED)) {
    const v = params.get(name);
    if (v !== null && values.includes(v)) root.setAttribute(`data-p158-${name}`, v);
  }
}
