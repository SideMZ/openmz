const engineGlobals = new Set(['PluginManager', 'SceneManager', 'Utils']);

function isPresenceCheck(node) {
  const parent = node.parent;
  switch (parent.type) {
    case 'IfStatement':
    case 'ConditionalExpression':
      return parent.test === node;
    case 'UnaryExpression':
      return parent.operator === '!' || parent.operator === 'typeof';
    case 'LogicalExpression':
      return parent.left === node;
    case 'MemberExpression':
      return parent.object === node && parent.optional;
    default:
      return false;
  }
}

export default {
  meta: { name: 'openmz' },
  rules: {
    'loaded-engine-globals': {
      create(context) {
        return {
          Identifier(node) {
            if (!engineGlobals.has(node.name)) {
              return;
            }
            const parent = node.parent;
            const qualified = parent.type === 'MemberExpression' && parent.property === node && !parent.computed;
            if (qualified && !['globalThis', 'window'].includes(parent.object.name)) {
              return;
            }
            const global = qualified ? parent : node;
            const access = global.parent;
            const fixedMethod =
              node.name === 'PluginManager' &&
              access.type === 'MemberExpression' &&
              access.object === global &&
              ['parameters', 'registerCommand', 'setup'].includes(access.property.name);
            if (!isPresenceCheck(global) && !(fixedMethod && (isPresenceCheck(access) || access.parent.optional))) {
              return;
            }
            const name = qualified ? parent.object.name : node.name;
            for (let scope = context.sourceCode.getScope(node); scope; scope = scope.upper) {
              if (scope.set.get(name)?.defs.length) {
                return;
              }
            }
            context.report({ node, message: `${node.name} is available before PluginManager.setup loads plugins.` });
          },
        };
      },
    },
  },
};
