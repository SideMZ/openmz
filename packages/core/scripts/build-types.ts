import { copyFile, mkdir, readFile, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';
import { engineMethods, globalClassNames, nestedClasses } from './emit-engine.ts';

const root = new URL('../', import.meta.url);
const config = ts.getParsedCommandLineOfConfigFile(
  fileURLToPath(new URL('tsconfig.types.json', root)),
  {},
  {
    ...ts.sys,
    onUnRecoverableConfigFileDiagnostic(diagnostic) {
      throw new Error(ts.flattenDiagnosticMessageText(diagnostic.messageText, '\n'));
    },
  },
);
if (!config) {
  throw new Error('Cannot read the engine declaration config.');
}

const locals: Array<string> = [];
const globals: Array<string> = [];
const program = ts.createProgram(config.fileNames, config.options);
for (const filename of config.fileNames) {
  const file = program.getSourceFile(filename);
  if (file && !file.isDeclarationFile && ts.isExternalModule(file)) {
    throw new Error(`${filename}: engine implementation files must be classic global scripts`);
  }
}
const result = program.emit(undefined, (filename, source) => {
  const file = ts.createSourceFile(filename, source, ts.ScriptTarget.Latest, true);
  for (const statement of file.statements) {
    const name =
      ts.isClassDeclaration(statement) || ts.isModuleDeclaration(statement) ? statement.name?.text : undefined;
    let text = statement.getFullText(file);
    // These classes exist under another runtime name, not as standalone globals.
    if (name && (globalClassNames.has(name) || nestedClasses.has(name))) {
      locals.push(text);
      continue;
    }
    for (const [sourceMethod, method] of engineMethods) {
      if (name !== method.owner || !ts.isClassDeclaration(statement)) {
        continue;
      }
      const parent = statement.heritageClauses?.[0]?.types[0].expression.getText(file);
      if (!parent) {
        throw new Error(`Missing parent of ${name}`);
      }
      // Pixi's legacy string accessor is replaced by an MZ method on these two subclasses.
      const base = `${name}Base`;
      // Mapped types turn inherited methods into properties. Leave overrides to the subclass.
      const ownMethods = statement.members
        .filter(ts.isMethodDeclaration)
        .map((member) =>
          JSON.stringify(member.name.getText(file) === sourceMethod ? method.name : member.name.getText(file)),
        );
      locals.push(
        `declare const ${base}: Omit<typeof ${parent}, 'prototype'> & { new (...args: ConstructorParameters<typeof ${parent}>): Omit<${parent}, ${[...new Set(ownMethods)].join(' | ')}> };`,
      );
      text = text
        .replace(`extends ${parent} {`, `extends ${base} {`)
        .replace(`    ${sourceMethod}(`, `    ${method.name}(`);
    }
    globals.push(text.replace(/^declare /m, ''));
  }
});
const diagnostics = [...config.errors, ...result.diagnostics];
if (diagnostics.length) {
  throw new Error(ts.formatDiagnostics(diagnostics, ts.createCompilerHost(config.options)));
}

const environment = await readFile(new URL('src/environment.d.ts', root), 'utf8');
const aliases = Array.from(globalClassNames, ([local, name]) => `${local} as ${name}`).join(', ');
const index = [
  '/// <reference path="./data.d.ts" />',
  environment,
  ...locals,
  `export type { ${aliases} };`,
  'declare global {',
  ...globals,
  '}',
  '',
].join('\n');
const outDir = new URL('dist/types/', root);
await mkdir(outDir, { recursive: true });
await Promise.all([
  copyFile(new URL('src/data.d.ts', root), new URL('data.d.ts', outDir)),
  writeFile(new URL('index.d.ts', outDir), index),
]);
