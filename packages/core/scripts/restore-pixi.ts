import type { Edit, SgNode } from '@ast-grep/napi';
import assert from 'node:assert/strict';
import { Lang, parse } from '@ast-grep/napi';

function requiredNode(node: SgNode | null | undefined): SgNode {
  assert(node, 'Expected an AST node');
  return node;
}

function unsupported(node: SgNode, message: string, filename: string): never {
  const { line, column } = node.range().start;
  throw new Error(`${filename}:${line + 1}:${column + 1}: ${message}`);
}

export function restorePixiInitializers(source: string, filename: string = '<source>') {
  const root = parse(Lang.JavaScript, source).root();
  const edits: Array<Edit> = [];
  for (const node of root.findAll({ rule: { any: [{ kind: 'class_declaration' }, { kind: 'class' }] } })) {
    const parent = node
      .children()
      .find((child) => child.kind() === 'class_heritage')
      ?.children()
      .find((child) => child.isNamed())
      ?.text();
    if (!parent?.startsWith('PIXI.')) {
      continue;
    }
    const methods = requiredNode(node.field('body'))
      .children()
      .filter((child) => child.kind() === 'method_definition');
    const constructor = methods.find((method) => requiredNode(method.field('name')).text() === 'constructor');
    const initialize = methods.find((method) => requiredNode(method.field('name')).text() === 'initialize');
    if (!constructor || !initialize) {
      continue;
    }
    const body = requiredNode(constructor.field('body'));
    const statements = body.children().filter((child) => child.isNamed() && child.kind() !== 'comment');
    const hook = statements.at(-1);
    const call = hook?.children().find((child) => child.kind() === 'call_expression');
    let callee = call?.field('function');
    while (callee?.kind() === 'parenthesized_expression') {
      callee = callee.children().find((child) => child.isNamed());
    }
    if (!hook || !callee?.matches('this.initialize')) {
      unsupported(constructor, 'Expected the Pixi constructor to end with this.initialize()', filename);
    }
    const superEdits = body.findAll({ rule: { pattern: 'super($$$ARGS)' } }).map((call) => {
      const args = requiredNode(call.field('arguments')).text().slice(1, -1);
      return call.replace(`${parent}.call(this${args.trim() ? `, ${args}` : ''})`);
    });
    // Move parent construction into the hook so legacy plugin objects are initialized in place.
    const prefix = body.commitEdits([...superEdits, hook.replace('')]).slice(1, -1);
    const ctorParams = requiredNode(constructor.field('parameters'));
    const initParams = requiredNode(initialize.field('parameters'));
    const namedCtorParams = ctorParams.children().filter((child) => child.isNamed());
    const namedInitParams = initParams.children().filter((child) => child.isNamed());
    const isRestOnly = namedCtorParams.length === 1 && namedCtorParams[0].kind() === 'rest_pattern';
    if (!isRestOnly) {
      if (namedCtorParams.length > 0) {
        if (namedInitParams.length === 0) {
          edits.push(initParams.replace(ctorParams.text()));
        } else {
          const ctorNames = namedCtorParams.map((param) => param.text().trim());
          const initNames = namedInitParams.map((param) => param.text().trim());
          if (ctorNames.length !== initNames.length || ctorNames.some((name, index) => name !== initNames[index])) {
            unsupported(
              initialize,
              'Expected initialize() parameters to be empty or match the Pixi constructor parameters',
              filename,
            );
          }
        }
      }
      edits.push(ctorParams.replace('(...args)'), body.replace('{\n        this.initialize(...args);\n    }'));
    } else {
      edits.push(body.replace(`{\n        ${hook.text()}\n    }`));
    }
    const initializeBody = requiredNode(initialize.field('body'));
    edits.push(initializeBody.replace(`{${prefix}${initializeBody.text().slice(1)}`));
  }
  return root.commitEdits(edits);
}
