import { stripTypeScriptTypes } from 'node:module';
import { Lang, parse } from '@ast-grep/napi';

export const globalClassNames = new Map([
  ['RmmzWindow', 'Window'],
  ['RmmzStorageManager', 'StorageManager'],
]);
export const engineMethods = new Map([
  ['actorName', { owner: 'Sprite_Name', name: 'name' }],
  ['inputName', { owner: 'Window_NameEdit', name: 'name' }],
]);
export const nestedClasses = new Map([
  ['GraphicsFPSCounter', ['Graphics', 'FPSCounter']],
  ['TilemapLayer', ['Tilemap', 'Layer']],
  ['TilemapCombinedLayer', ['Tilemap', 'CombinedLayer']],
]);

export function emitEngineSource(source: string) {
  const javascript = stripTypeScriptTypes(source);
  let root = parse(Lang.JavaScript, javascript).root();
  const references = root
    .findAll({
      rule: { any: [{ kind: 'identifier' }, { kind: 'property_identifier' }] },
    })
    .flatMap((node) => {
      if (node.text() === 'actorName') {
        const owner = node
          .ancestors()
          .find((ancestor) => ancestor.kind() === 'class_declaration' || ancestor.kind() === 'class');
        if (owner?.field('name')?.text() !== engineMethods.get('actorName')?.owner) {
          return [];
        }
      }
      const replacement =
        node.kind() === 'identifier' ? globalClassNames.get(node.text()) : engineMethods.get(node.text())?.name;
      return replacement ? [node.replace(replacement)] : [];
    });
  const renamed = root.commitEdits(references);
  root = parse(Lang.JavaScript, renamed).root();
  const edits = [];
  for (const node of root.findAll({ rule: { kind: 'class_declaration' } })) {
    const name = node.field('name');
    if (!name) {
      continue;
    }
    const target = nestedClasses.get(name.text());
    if (!target) {
      continue;
    }
    const [owner, member] = target;
    const assignment = root.find(`${owner}.${member} = ${name.text()}`)?.parent();
    if (!assignment) {
      throw new Error(`Missing nested class assignment: ${owner}.${member}`);
    }
    const body = node.text().slice(name.range().end.index - node.range().start.index);
    edits.push(node.replace(`${owner}.${member} = class ${member}${body};`), assignment.replace(''));
  }
  return root.commitEdits(edits);
}
