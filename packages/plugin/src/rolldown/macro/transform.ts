import type { Edit, SgNode } from '@ast-grep/napi';
import type { Plugin } from 'rolldown';
import type { CollectedPluginMacros } from './types.ts';
import { Buffer } from 'node:buffer';
import { basename, dirname } from 'node:path';
import { pathToFileURL } from 'node:url';
import { Lang, parse } from '@ast-grep/napi';
import { rolldown } from 'rolldown';
import { emitPluginBanner, normalizePluginOptions, validateCommandSchema, validateParametersSchema } from './banner.ts';
import { emitReadParametersCode, emitRegisterCommandCode } from './codegen.ts';

const MACRO_MODULE_ID = '@openmz/plugin/macro';
const PLUGIN_UTILS_MODULE_ID = '@openmz/plugin';
const RESOLVE_HELPER_NAME = '__openmzResolvePluginName';

type MacroKind = 'definePlugin' | 'defineParameters' | 'defineCommand';

const MACRO_NAMES = new Set<string>(['definePlugin', 'defineParameters', 'defineCommand']);

function isMacroName(value: string): value is MacroKind {
  return MACRO_NAMES.has(value);
}

interface ParsedImport {
  node: SgNode;
  source: string;
  isTypeOnly: boolean;
  defaultBinding?: string;
  namespaceBinding?: string;
  namedBindings: Array<{
    imported: string;
    local: string;
    isTypeOnly: boolean;
    rawText: string;
  }>;
  attributesText: string;
  allValueBindings: Array<string>;
}

interface TopLevelDecl {
  node: SgNode;
  isExported: boolean;
  isTypeOnly: boolean;
  bindings: Array<string>;
  references: Set<string>;
  containsMacroCall: boolean;
}

interface MacroCallMatch {
  kind: MacroKind;
  callNode: SgNode;
  statementNode: SgNode | null;
  argNode: SgNode;
}

function stripStringQuotes(literal: string): string {
  if ((literal.startsWith("'") && literal.endsWith("'")) || (literal.startsWith('"') && literal.endsWith('"'))) {
    return literal.slice(1, -1);
  }
  return literal;
}

function extractPatternBindings(node: SgNode | null, out: Array<string>): void {
  if (!node) {
    return;
  }
  const kind = node.kind();
  if (kind === 'identifier' || kind === 'shorthand_property_identifier_pattern') {
    out.push(node.text());
    return;
  }
  if (kind === 'pair_pattern') {
    extractPatternBindings(node.field('value'), out);
    return;
  }
  if (kind === 'assignment_pattern') {
    extractPatternBindings(node.field('left'), out);
    return;
  }
  if (kind === 'rest_pattern' || kind === 'array_pattern' || kind === 'object_pattern') {
    for (const child of node.children()) {
      extractPatternBindings(child, out);
    }
  }
}

function collectReferencedIdentifiers(node: SgNode): Set<string> {
  const refs = new Set<string>();
  for (const current of node.findAll({
    rule: { any: [{ kind: 'identifier' }, { kind: 'shorthand_property_identifier' }] },
  })) {
    const parent = current.parent();
    const parentKind = parent?.kind();
    const isPropertyKey =
      parentKind === 'pair' &&
      parent?.field('key')?.range().start.index === current.range().start.index &&
      current.kind() !== 'shorthand_property_identifier';
    const isMemberProperty =
      parentKind === 'member_expression' &&
      parent?.field('property')?.range().start.index === current.range().start.index;
    if (!isPropertyKey && !isMemberProperty) {
      refs.add(current.text());
    }
  }
  return refs;
}

function parseImportStatement(node: SgNode): ParsedImport | null {
  const sourceNode = node.field('source');
  if (!sourceNode) {
    return null;
  }
  const source = stripStringQuotes(sourceNode.text());
  const children = node.children();
  const isTypeOnly = children.some((child) => child.kind() === 'type');
  const clause = children.find((child) => child.kind() === 'import_clause');
  const attributesNode = children.find((child) => child.kind() === 'import_attribute');
  const attributesText = attributesNode ? ` ${attributesNode.text()}` : '';

  const parsed: ParsedImport = {
    node,
    source,
    isTypeOnly,
    namedBindings: [],
    attributesText,
    allValueBindings: [],
  };

  if (!clause || isTypeOnly) {
    return parsed;
  }

  for (const child of clause.children()) {
    const kind = child.kind();
    if (kind === 'identifier') {
      parsed.defaultBinding = child.text();
      parsed.allValueBindings.push(parsed.defaultBinding);
    } else if (kind === 'namespace_import') {
      const id = child.children().find((item) => item.kind() === 'identifier');
      if (id) {
        parsed.namespaceBinding = id.text();
        parsed.allValueBindings.push(parsed.namespaceBinding);
      }
    } else if (kind === 'named_imports') {
      for (const spec of child.children()) {
        if (spec.kind() !== 'import_specifier') {
          continue;
        }
        const specIsType = spec.children().some((item) => item.kind() === 'type');
        const nameNode = spec.field('name');
        if (!nameNode) {
          continue;
        }
        const aliasNode = spec.field('alias');
        const imported = nameNode.text();
        const local = aliasNode ? aliasNode.text() : imported;
        parsed.namedBindings.push({
          imported,
          local,
          isTypeOnly: specIsType,
          rawText: spec.text(),
        });
        if (!specIsType) {
          parsed.allValueBindings.push(local);
        }
      }
    }
  }

  return parsed;
}

function rebuildImportWithBindings(parsed: ParsedImport, needed: ReadonlySet<string>): string | null {
  if (parsed.isTypeOnly) {
    return parsed.node.text();
  }
  const parts: Array<string> = [];
  if (parsed.defaultBinding && needed.has(parsed.defaultBinding)) {
    parts.push(parsed.defaultBinding);
  }
  if (parsed.namespaceBinding && needed.has(parsed.namespaceBinding)) {
    parts.push(`* as ${parsed.namespaceBinding}`);
  }
  const keptNamed = parsed.namedBindings.filter((spec) => spec.isTypeOnly || needed.has(spec.local));
  if (keptNamed.length > 0) {
    parts.push(`{ ${keptNamed.map((spec) => spec.rawText).join(', ')} }`);
  }
  if (parts.length === 0) {
    return null;
  }
  return `import ${parts.join(', ')} from ${JSON.stringify(parsed.source)}${parsed.attributesText};`;
}

function getPropertyKeyName(node: SgNode): string | null {
  const kind = node.kind();
  if (kind === 'property_identifier' || kind === 'identifier') {
    return node.text();
  }
  if (kind === 'string') {
    return stripStringQuotes(node.text());
  }
  return null;
}

interface CommandHandlerExtraction {
  handlerExpr: string;
  evalObjectText: string;
}

interface EvalSliceResult {
  virtualSource: string;
  usedLocalDecls: Set<TopLevelDecl>;
}

function extractCommandHandlerFromObject(objectNode: SgNode): CommandHandlerExtraction {
  for (const child of objectNode.children()) {
    const kind = child.kind();
    if (kind === 'pair') {
      const keyNode = child.field('key');
      const valueNode = child.field('value');
      if (keyNode && valueNode && getPropertyKeyName(keyNode) === 'handler') {
        return {
          handlerExpr: valueNode.text(),
          evalObjectText: objectNode.commitEdits([child.replace('handler: () => {}')]),
        };
      }
    } else if (kind === 'method_definition') {
      const nameNode = child.field('name');
      if (nameNode && getPropertyKeyName(nameNode) === 'handler') {
        const handlerExpr = child.commitEdits([nameNode.replace('function')]);
        return {
          handlerExpr,
          evalObjectText: objectNode.commitEdits([child.replace('handler: () => {}')]),
        };
      }
    } else if (kind === 'shorthand_property_identifier' && child.text() === 'handler') {
      return {
        handlerExpr: 'handler',
        evalObjectText: objectNode.commitEdits([child.replace('handler: () => {}')]),
      };
    }
  }

  throw new Error('defineCommand() requires a "handler" property.');
}

function parseTopLevelDeclaration(node: SgNode, macroCallRanges: ReadonlyArray<[number, number]>): TopLevelDecl | null {
  const kind = node.kind();
  const nodeStart = node.range().start.index;
  const nodeEnd = node.range().end.index;
  const containsMacroCall = macroCallRanges.some(([start, end]) => start >= nodeStart && end <= nodeEnd);

  let isExported = false;
  let inner: SgNode | null = node;
  if (kind === 'export_statement') {
    isExported = true;
    inner = node.field('declaration');
    if (!inner) {
      return null;
    }
  }

  const innerKind = inner.kind();
  if (innerKind === 'interface_declaration' || innerKind === 'type_alias_declaration') {
    return {
      node,
      isExported,
      isTypeOnly: true,
      bindings: [],
      references: new Set(),
      containsMacroCall,
    };
  }

  const bindings: Array<string> = [];
  if (innerKind === 'lexical_declaration' || innerKind === 'variable_declaration') {
    for (const child of inner.children()) {
      if (child.kind() === 'variable_declarator') {
        extractPatternBindings(child.field('name'), bindings);
      }
    }
  } else if (innerKind === 'function_declaration' || innerKind === 'class_declaration') {
    const name = inner.field('name');
    if (name) {
      bindings.push(name.text());
    }
  } else {
    return null;
  }

  const references = collectReferencedIdentifiers(node);
  for (const binding of bindings) {
    references.delete(binding);
  }

  return {
    node,
    isExported,
    isTypeOnly: false,
    bindings,
    references,
    containsMacroCall,
  };
}

function buildEvalSlice(
  evalExpr: string,
  imports: ReadonlyArray<ParsedImport>,
  declarations: ReadonlyArray<TopLevelDecl>,
  overrideDeclText: ReadonlyMap<SgNode, string> = new Map(),
): EvalSliceResult {
  const exprRoot = parse(Lang.TypeScript, `(${evalExpr})`).root();
  const worklist = [...collectReferencedIdentifiers(exprRoot)];
  const visitedIds = new Set<string>();
  const neededDecls = new Set<TopLevelDecl>();
  const neededImportBindings = new Map<ParsedImport, Set<string>>();

  const bindingToDecl = new Map<string, TopLevelDecl>();
  for (const decl of declarations) {
    if (decl.containsMacroCall) {
      continue;
    }
    for (const binding of decl.bindings) {
      bindingToDecl.set(binding, decl);
    }
  }

  const bindingToImport = new Map<string, ParsedImport>();
  for (const imp of imports) {
    for (const binding of imp.allValueBindings) {
      bindingToImport.set(binding, imp);
    }
  }

  while (worklist.length > 0) {
    const id = worklist.pop();
    if (!id || visitedIds.has(id)) {
      continue;
    }
    visitedIds.add(id);

    const decl = bindingToDecl.get(id);
    if (decl && !neededDecls.has(decl)) {
      neededDecls.add(decl);
      for (const ref of decl.references) {
        if (!visitedIds.has(ref)) {
          worklist.push(ref);
        }
      }
      continue;
    }

    const imp = bindingToImport.get(id);
    if (imp) {
      let set = neededImportBindings.get(imp);
      if (!set) {
        set = new Set();
        neededImportBindings.set(imp, set);
      }
      set.add(id);
    }
  }

  const lines: Array<string> = [];
  for (const imp of imports) {
    if (imp.isTypeOnly) {
      lines.push(imp.node.text());
      continue;
    }
    const needed = neededImportBindings.get(imp);
    if (!needed || needed.size === 0) {
      continue;
    }
    const rebuilt = rebuildImportWithBindings(imp, needed);
    if (rebuilt) {
      lines.push(rebuilt);
    }
  }

  for (const decl of declarations) {
    if (decl.isTypeOnly || neededDecls.has(decl)) {
      lines.push(overrideDeclText.get(decl.node) ?? decl.node.text());
    }
  }

  lines.push(`export default (${evalExpr});`);
  return { virtualSource: `${lines.join('\n')}\n`, usedLocalDecls: neededDecls };
}

async function evaluateVirtualModule<T>(
  sourceFilePath: string,
  virtualSource: string,
  tag: string,
  parseResult: (raw: unknown) => T,
): Promise<T> {
  const virtualId = `\0openmz-macro-eval:${sourceFilePath}:${tag}.ts`;
  const bundle = await rolldown({
    input: virtualId,
    platform: 'node',
    transform: {
      define: {
        'import.meta.url': JSON.stringify(pathToFileURL(sourceFilePath).href),
        'import.meta.filename': JSON.stringify(sourceFilePath),
        'import.meta.dirname': JSON.stringify(dirname(sourceFilePath)),
      },
    },
    plugins: [
      {
        name: 'openmz-macro-eval-entry',
        resolveId(source, importer) {
          if (source === virtualId) {
            return virtualId;
          }
          if (importer === virtualId) {
            return this.resolve(source, sourceFilePath, { skipSelf: true });
          }
          return null;
        },
        load(id) {
          if (id === virtualId) {
            return virtualSource;
          }
          return null;
        },
      },
    ],
  });

  try {
    const result = await bundle.generate({
      format: 'esm',
      codeSplitting: false,
    });
    const esmCode = result.output[0].code;
    const dataUrl = `data:text/javascript;base64,${Buffer.from(esmCode, 'utf8').toString('base64')}`;
    // Dynamic data: URL import evaluates the compiled ESM macro slice in Node.
    // oxlint-disable-next-line typescript/no-unsafe-assignment
    const evaluated: { default: unknown } = await import(dataUrl);
    return parseResult(evaluated.default);
  } finally {
    await bundle.close();
  }
}

function collectRemainingReferences(root: SgNode, ignoreNode: SgNode): Set<string> {
  const ignoreStart = ignoreNode.range().start.index;
  const ignoreEnd = ignoreNode.range().end.index;
  const refs = new Set<string>();
  for (const child of root.children()) {
    const range = child.range();
    if (range.start.index === ignoreStart && range.end.index === ignoreEnd) {
      continue;
    }
    if (child.kind() === 'import_statement') {
      continue;
    }
    for (const ref of collectReferencedIdentifiers(child)) {
      refs.add(ref);
    }
  }
  return refs;
}

function pruneDeadMacroBindings(source: string, macroSliceBindings: ReadonlySet<string>): string {
  let current = source;
  // Iteratively prune dead non-exported local macro declarations and unused imports.
  for (let pass = 0; pass < 16; pass++) {
    const root = parse(Lang.TypeScript, current).root();
    const edits: Array<Edit> = [];

    for (const child of root.children()) {
      const kind = child.kind();
      if (kind === 'lexical_declaration' || kind === 'variable_declaration') {
        const bindings: Array<string> = [];
        for (const decl of child.children()) {
          if (decl.kind() === 'variable_declarator') {
            extractPatternBindings(decl.field('name'), bindings);
          }
        }
        if (bindings.length > 0 && bindings.every((binding) => macroSliceBindings.has(binding))) {
          const remaining = collectRemainingReferences(root, child);
          if (bindings.every((binding) => !remaining.has(binding))) {
            edits.push(child.replace(''));
          }
        }
      } else if (kind === 'import_statement') {
        const parsed = parseImportStatement(child);
        if (!parsed || parsed.isTypeOnly || parsed.allValueBindings.length === 0) {
          continue;
        }
        const remaining = collectRemainingReferences(root, child);
        const kept = new Set(parsed.allValueBindings.filter((binding) => remaining.has(binding)));
        if (kept.size === parsed.allValueBindings.length) {
          continue;
        }
        const rebuilt = rebuildImportWithBindings(parsed, kept);
        edits.push(child.replace(rebuilt ?? ''));
      }
    }

    if (edits.length === 0) {
      break;
    }
    current = root.commitEdits(edits);
  }
  return current;
}

function extractManualHeader(source: string): string {
  return parse(Lang.TypeScript, source)
    .root()
    .children()
    .filter(
      (node) => node.kind() === 'comment' && (node.text().startsWith('/*:') || node.text().startsWith('/*~struct~')),
    )
    .map((node) => node.text())
    .join('\n');
}

/** Compiles macros and keeps their metadata inside the Rolldown lifecycle. */
export function createPluginMacroPlugin(): Plugin {
  let collected: CollectedPluginMacros = { commands: [] };
  const commandNames = new Set<string>();
  const manualHeaders = new Map<string, string>();
  let fallbackPluginName: string;
  let macroCount = 0;
  let evalCounter = 0;

  return {
    name: 'openmz-plugin-macro',
    outputOptions(options) {
      if (!options.file) {
        throw new Error('Set output.file to the RPG Maker plugin filename.');
      }
      fallbackPluginName = basename(options.file).replace(/\.js$/i, '');
      return { format: 'iife', codeSplitting: false, strict: false, ...options };
    },
    buildStart() {
      collected = { commands: [] };
      commandNames.clear();
      manualHeaders.clear();
      macroCount = 0;
      evalCounter = 0;
    },
    generateBundle(_options, bundle) {
      for (const chunk of Object.values(bundle)) {
        if (chunk.type === 'chunk' && chunk.isEntry) {
          const header = macroCount > 0 ? emitPluginBanner(collected) : manualHeaders.get(chunk.facadeModuleId ?? '');
          if (header) {
            // Banner hooks are skipped for chunks containing only erased macro declarations.
            chunk.code = `${header}\n${chunk.code}`;
          }
        }
      }
    },
    async transform(code, id) {
      if (code.includes('/*:') || code.includes('/*~struct~')) {
        manualHeaders.set(id, extractManualHeader(code));
      }
      if (!code.includes(MACRO_MODULE_ID)) {
        return null;
      }

      const root = parse(Lang.TypeScript, code).root();
      const imports: Array<ParsedImport> = [];
      const directMacros = new Map<string, MacroKind>();
      const namespaceMacros = new Set<string>();

      for (const child of root.children()) {
        if (child.kind() !== 'import_statement') {
          continue;
        }
        const parsed = parseImportStatement(child);
        if (!parsed) {
          continue;
        }
        imports.push(parsed);
        if (parsed.source !== MACRO_MODULE_ID || parsed.isTypeOnly) {
          continue;
        }
        if (parsed.namespaceBinding) {
          namespaceMacros.add(parsed.namespaceBinding);
        }
        for (const spec of parsed.namedBindings) {
          if (!spec.isTypeOnly && isMacroName(spec.imported)) {
            directMacros.set(spec.local, spec.imported);
          }
        }
      }

      if (directMacros.size === 0 && namespaceMacros.size === 0) {
        return null;
      }

      const matches: Array<MacroCallMatch> = [];
      for (const current of root.findAll({ rule: { kind: 'call_expression' } })) {
        const fn = current.field('function');
        let matchedKind: MacroKind | undefined;
        if (fn?.kind() === 'identifier') {
          matchedKind = directMacros.get(fn.text());
        } else if (fn?.kind() === 'member_expression') {
          const obj = fn.field('object');
          const prop = fn.field('property');
          const propName = prop?.text();
          if (obj?.kind() === 'identifier' && namespaceMacros.has(obj.text()) && propName && isMacroName(propName)) {
            matchedKind = propName;
          }
        }
        if (!matchedKind) {
          continue;
        }
        const argsNode = current.field('arguments');
        const argNodes = argsNode ? argsNode.children().filter((child) => child.isNamed()) : [];
        if (argNodes.length !== 1) {
          throw new Error(`${matchedKind}() expects exactly 1 argument in ${id}.`);
        }
        const parent = current.parent();
        matches.push({
          kind: matchedKind,
          callNode: current,
          statementNode: parent?.kind() === 'expression_statement' ? parent : null,
          argNode: argNodes[0],
        });
      }

      if (matches.length === 0) {
        return null;
      }

      const macroCallRanges: Array<[number, number]> = matches.map((match) => [
        match.callNode.range().start.index,
        match.callNode.range().end.index,
      ]);
      const declarations: Array<TopLevelDecl> = [];
      for (const child of root.children()) {
        const decl = parseTopLevelDeclaration(child, macroCallRanges);
        if (decl) {
          declarations.push(decl);
        }
      }

      const edits: Array<Edit> = [];
      const macroSliceBindings = new Set<string>();
      let needsResolveHelper = false;

      matches.sort((a, b) => a.callNode.range().start.index - b.callNode.range().start.index);

      for (const match of matches) {
        macroCount += 1;
        evalCounter += 1;

        if (match.kind === 'definePlugin') {
          if (collected.plugin !== undefined) {
            throw new Error(`definePlugin() can only be called once per plugin (duplicate in ${id}).`);
          }
          const { virtualSource, usedLocalDecls } = buildEvalSlice(match.argNode.text(), imports, declarations);
          for (const decl of usedLocalDecls) {
            for (const binding of decl.bindings) {
              macroSliceBindings.add(binding);
            }
          }
          collected.plugin = await evaluateVirtualModule(
            id,
            virtualSource,
            `plugin-${evalCounter}`,
            normalizePluginOptions,
          );
          const target = match.statementNode ?? match.callNode;
          edits.push(target.replace(match.statementNode ? '' : 'undefined'));
        } else if (match.kind === 'defineParameters') {
          if (collected.parameters !== undefined) {
            throw new Error(`defineParameters() can only be called once per plugin (duplicate in ${id}).`);
          }
          const { virtualSource, usedLocalDecls } = buildEvalSlice(match.argNode.text(), imports, declarations);
          for (const decl of usedLocalDecls) {
            for (const binding of decl.bindings) {
              macroSliceBindings.add(binding);
            }
          }
          const validated = await evaluateVirtualModule(id, virtualSource, `params-${evalCounter}`, (raw) =>
            validateParametersSchema(raw),
          );
          collected.parameters = validated;
          if (match.statementNode) {
            edits.push(match.statementNode.replace(''));
          } else {
            const generated = emitReadParametersCode(fallbackPluginName, validated, RESOLVE_HELPER_NAME);
            if (generated.includes(RESOLVE_HELPER_NAME)) {
              needsResolveHelper = true;
            }
            edits.push(match.callNode.replace(generated));
          }
        } else {
          let evalExpr = match.argNode.text();
          let handlerExpr: string;
          const overrideDecls = new Map<SgNode, string>();

          if (match.argNode.kind() === 'object') {
            const extracted = extractCommandHandlerFromObject(match.argNode);
            handlerExpr = extracted.handlerExpr;
            evalExpr = extracted.evalObjectText;
          } else if (match.argNode.kind() === 'identifier') {
            const identName = match.argNode.text();
            const localDecl = declarations.find((decl) => !decl.containsMacroCall && decl.bindings.includes(identName));
            const declarator = localDecl?.node
              .findAll({ rule: { kind: 'variable_declarator' } })
              .find((node) => node.field('name')?.text() === identName);
            const initValue = declarator?.field('value');
            if (localDecl && initValue?.kind() === 'object') {
              const extracted = extractCommandHandlerFromObject(initValue);
              handlerExpr = extracted.handlerExpr;
              overrideDecls.set(
                localDecl.node,
                localDecl.node.commitEdits([initValue.replace(extracted.evalObjectText)]),
              );
            } else {
              handlerExpr = `(${evalExpr}).handler`;
            }
          } else {
            handlerExpr = `(${evalExpr}).handler`;
          }

          const { virtualSource, usedLocalDecls } = buildEvalSlice(evalExpr, imports, declarations, overrideDecls);
          for (const decl of usedLocalDecls) {
            for (const binding of decl.bindings) {
              macroSliceBindings.add(binding);
            }
          }
          const validated = await evaluateVirtualModule(
            id,
            virtualSource,
            `command-${evalCounter}`,
            validateCommandSchema,
          );
          if (commandNames.has(validated.name)) {
            throw new Error(`Duplicate defineCommand() name "${validated.name}" in ${id}.`);
          }
          commandNames.add(validated.name);
          collected.commands.push(validated);

          const generated = emitRegisterCommandCode(
            fallbackPluginName,
            validated.name,
            validated.args,
            handlerExpr,
            RESOLVE_HELPER_NAME,
          );
          needsResolveHelper = true;
          edits.push(match.callNode.replace(generated));
        }
      }

      let transformed = root.commitEdits(edits);
      transformed = pruneDeadMacroBindings(transformed, macroSliceBindings);

      if (needsResolveHelper) {
        transformed = `import { resolvePluginName as ${RESOLVE_HELPER_NAME} } from ${JSON.stringify(PLUGIN_UTILS_MODULE_ID)};\n${transformed}`;
      }

      return { code: transformed };
    },
  };
}
