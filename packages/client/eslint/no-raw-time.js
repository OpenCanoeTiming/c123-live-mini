/**
 * clock/no-raw-time: time is read through the injected Clock only
 * (c123 TEST-ARCHITECTURE §5). Reports a reference to the global
 * `Date.now`, `performance.now`, `setTimeout`, `setInterval` or
 * `requestAnimationFrame`, and `new Date()` without arguments, also when
 * reached through `globalThis`, `window` or `self`.
 */
const GLOBAL_OBJECTS = new Set(['globalThis', 'window', 'self']);
const TIMERS = new Set(['setTimeout', 'setInterval', 'requestAnimationFrame']);
const NOW_OWNERS = new Set(['Date', 'performance']);

function propertyName(member) {
  if (member.computed) return member.property.type === 'Literal' ? String(member.property.value) : null;
  return member.property.type === 'Identifier' ? member.property.name : null;
}

/** Steps up from a global reference through `.window`, `.globalThis`, `.self`; returns the node and its name. */
function unwrap(identifier) {
  let node = identifier;
  let name = identifier.name;
  while (GLOBAL_OBJECTS.has(name) && node.parent.type === 'MemberExpression' && node.parent.object === node) {
    const next = propertyName(node.parent);
    if (next === null) return null;
    node = node.parent;
    name = next;
  }
  return { node, name };
}

function isRawTime({ node, name }) {
  if (TIMERS.has(name)) return true;
  if (!NOW_OWNERS.has(name)) return false;
  const parent = node.parent;
  if (parent.type === 'MemberExpression' && parent.object === node && propertyName(parent) === 'now') return true;
  return name === 'Date' && parent.type === 'NewExpression' && parent.callee === node && parent.arguments.length === 0;
}

/** @type {import('eslint').Rule.RuleModule} */
export default {
  meta: {
    type: 'problem',
    docs: { description: 'Read time through the injected Clock, never the globals' },
    messages: { raw: 'Read time through the injected Clock (useClock / appClock), not {{name}}.' },
    schema: [],
  },
  create(context) {
    return {
      'Program:exit'(program) {
        const scope = context.sourceCode.getScope(program);
        const refs = [
          ...scope.through,
          ...scope.variables.filter((v) => v.defs.length === 0).flatMap((v) => v.references),
        ];
        for (const ref of refs) {
          const found = unwrap(ref.identifier);
          if (found && isRawTime(found)) {
            context.report({ node: found.node, messageId: 'raw', data: { name: found.name } });
          }
        }
      },
    };
  },
};
