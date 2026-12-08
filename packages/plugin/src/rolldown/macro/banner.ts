import type {
  CollectedPluginMacros,
  EvaluatedCommand,
  EvaluatedFieldSchema,
  EvaluatedParametersMap,
  EvaluatedPluginOptions,
  Label,
  LocalizedDescription,
  NoteDataType,
  NoteParamOption,
  SelectChoice,
  SerializedDefaultRecord,
  SerializedDefaultValue,
  SingleLocalePluginOptions,
} from './types.ts';

const PLUGIN_OPTION_KEYS = new Set([
  'plugindesc',
  'author',
  'url',
  'help',
  'base',
  'orderAfter',
  'orderBefore',
  'requiredAssets',
  'noteParams',
]);

const NOTE_DATA_TYPES = new Set<string>([
  'actors',
  'classes',
  'skills',
  'items',
  'weapons',
  'armors',
  'enemies',
  'states',
  'tilesets',
  'maps',
  'events',
]);

function isNoteDataType(value: string): value is NoteDataType {
  return NOTE_DATA_TYPES.has(value);
}

const LOCALE_KEY_PATTERN = /^[A-Za-z][A-Za-z0-9_-]*$/;
const STRUCT_TYPE_PATTERN = /^struct<([^>]+)>$/;

interface MutablePluginOptions {
  plugindesc?: Label;
  author?: Label;
  url?: Label;
  help?: Label;
  base?: ReadonlyArray<string>;
  orderAfter?: ReadonlyArray<string>;
  orderBefore?: ReadonlyArray<string>;
  requiredAssets?: ReadonlyArray<string>;
  noteParams?: ReadonlyArray<NoteParamOption>;
}

interface MutableParametersMap {
  [key: string]: EvaluatedFieldSchema;
}

type RawInputValue = string | number | boolean | null | undefined | ReadonlyArray<RawInputValue> | RawInputRecord;

interface RawInputRecord {
  readonly [key: string]: RawInputValue;
}

function isRawRecord(value: unknown): value is RawInputRecord {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function escapeCommentText(text: string): string {
  return text.replaceAll('*/', String.raw`*\/`);
}

function validateLocaleKeys(record: RawInputRecord, context: string): void {
  const keys = Object.keys(record);
  if (keys.length === 0) {
    throw new Error(`${context} cannot be an empty localized object.`);
  }
  for (const key of keys) {
    if (key !== 'default' && !LOCALE_KEY_PATTERN.test(key)) {
      throw new Error(`${context} contains invalid locale key "${key}".`);
    }
  }
  if (!('default' in record)) {
    throw new Error(`${context} must define a "default" entry for the default /*: block (found: ${keys.join(', ')}).`);
  }
}

function validateLabel(label: unknown, context: string): Label {
  if (typeof label === 'string') {
    return label;
  }
  if (!isRawRecord(label)) {
    throw new Error(`${context} must be a string or localized record.`);
  }
  validateLocaleKeys(label, context);
  const defaultText = label.default;
  if (typeof defaultText !== 'string') {
    throw new Error(`${context}.default must be a string.`);
  }
  const validated: Record<string, string> & { default: string } = { default: defaultText };
  for (const [locale, text] of Object.entries(label)) {
    if (typeof text !== 'string') {
      throw new Error(`${context}.${locale} must be a string.`);
    }
    validated[locale] = text;
  }
  return validated;
}

function collectLabelLocales(label: Label | undefined, locales: Set<string>, context: string): void {
  if (label === undefined) {
    return;
  }
  const validated = validateLabel(label, context);
  if (typeof validated === 'string') {
    return;
  }
  for (const key of Object.keys(validated)) {
    if (key !== 'default') {
      locales.add(key);
    }
  }
}

function resolveLabel(label: Label | undefined, locale: string | null): string | undefined {
  if (label === undefined) {
    return undefined;
  }
  if (typeof label === 'string') {
    return label;
  }
  if (locale === null) {
    return label.default;
  }
  return label[locale] ?? label.default;
}

function validateStringList(value: unknown, context: string): ReadonlyArray<string> | undefined {
  if (value === undefined) {
    return undefined;
  }
  if (!Array.isArray(value) || !value.every((item) => typeof item === 'string')) {
    throw new Error(`${context} must be an array of strings.`);
  }
  return value;
}

function validateNoteParams(value: unknown, context: string): ReadonlyArray<NoteParamOption> | undefined {
  if (value === undefined) {
    return undefined;
  }
  if (!Array.isArray(value)) {
    throw new Error(`${context} must be an array of note parameter declarations.`);
  }
  return value.map((item, index): NoteParamOption => {
    const itemContext = `${context}[${index}]`;
    if (!isRawRecord(item)) {
      throw new Error(`${itemContext} must be an object.`);
    }
    const { param, dir, type, data } = item;
    if (typeof param !== 'string' || !param.trim()) {
      throw new Error(`${itemContext}.param must be a non-empty string.`);
    }
    if (typeof dir !== 'string' || !dir.trim()) {
      throw new Error(`${itemContext}.dir must be a non-empty string.`);
    }
    if (type !== undefined && type !== 'file') {
      throw new Error(`${itemContext}.type must be "file" when specified.`);
    }
    if (typeof data !== 'string' || !isNoteDataType(data)) {
      throw new Error(`${itemContext}.data must be one of: ${[...NOTE_DATA_TYPES].join(', ')}.`);
    }
    return {
      param,
      dir,
      type: type ?? 'file',
      data,
    };
  });
}

function parseDefaultValue(value: unknown, context: string): SerializedDefaultValue {
  if (value === null || typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean') {
    return value;
  }
  if (Array.isArray(value)) {
    return value.map((item, index) => parseDefaultValue(item, `${context}[${index}]`));
  }
  if (isRawRecord(value)) {
    const record: Record<string, SerializedDefaultValue> = {};
    for (const [key, item] of Object.entries(value)) {
      if (item !== undefined) {
        record[key] = parseDefaultValue(item, `${context}.${key}`);
      }
    }
    return record;
  }
  throw new Error(`Unsupported default value at "${context}".`);
}

function parseSingleLocaleEntry(entry: RawInputRecord, locale: string): SingleLocalePluginOptions {
  for (const key of Object.keys(entry)) {
    if (!PLUGIN_OPTION_KEYS.has(key)) {
      throw new Error(`Unknown definePlugin().${locale} option "${key}".`);
    }
  }
  const readOptionalString = (field: string): string | undefined => {
    const value = entry[field];
    if (value === undefined) {
      return undefined;
    }
    if (typeof value !== 'string') {
      throw new Error(`definePlugin().${locale}.${field} must be a string.`);
    }
    return value;
  };
  return {
    plugindesc: readOptionalString('plugindesc'),
    author: readOptionalString('author'),
    url: readOptionalString('url'),
    help: readOptionalString('help'),
    base: validateStringList(entry.base, `definePlugin().${locale}.base`),
    orderAfter: validateStringList(entry.orderAfter, `definePlugin().${locale}.orderAfter`),
    orderBefore: validateStringList(entry.orderBefore, `definePlugin().${locale}.orderBefore`),
    requiredAssets: validateStringList(entry.requiredAssets, `definePlugin().${locale}.requiredAssets`),
    noteParams: validateNoteParams(entry.noteParams, `definePlugin().${locale}.noteParams`),
  };
}

/**
 * Normalizes either a `PluginOptions` object or a `Record<locale, SingleLocalePluginOptions>` map
 * into a unified `EvaluatedPluginOptions` structure with strict locale validation.
 */
export function normalizePluginOptions(raw: unknown): EvaluatedPluginOptions {
  if (!isRawRecord(raw)) {
    throw new Error('definePlugin() expects an options object.');
  }
  const keys = Object.keys(raw);
  if (keys.length === 0) {
    return {};
  }

  const hasPluginKey = keys.some((key) => PLUGIN_OPTION_KEYS.has(key));
  if (hasPluginKey) {
    for (const key of keys) {
      if (!PLUGIN_OPTION_KEYS.has(key)) {
        throw new Error(`Unknown definePlugin() option "${key}".`);
      }
    }
    const result: MutablePluginOptions = {};
    if (raw.plugindesc !== undefined) {
      result.plugindesc = validateLabel(raw.plugindesc, 'definePlugin.plugindesc');
    }
    if (raw.author !== undefined) {
      result.author = validateLabel(raw.author, 'definePlugin.author');
    }
    if (raw.url !== undefined) {
      result.url = validateLabel(raw.url, 'definePlugin.url');
    }
    if (raw.help !== undefined) {
      result.help = validateLabel(raw.help, 'definePlugin.help');
    }
    const base = validateStringList(raw.base, 'definePlugin.base');
    if (base) {
      result.base = base;
    }
    const orderAfter = validateStringList(raw.orderAfter, 'definePlugin.orderAfter');
    if (orderAfter) {
      result.orderAfter = orderAfter;
    }
    const orderBefore = validateStringList(raw.orderBefore, 'definePlugin.orderBefore');
    if (orderBefore) {
      result.orderBefore = orderBefore;
    }
    const requiredAssets = validateStringList(raw.requiredAssets, 'definePlugin.requiredAssets');
    if (requiredAssets) {
      result.requiredAssets = requiredAssets;
    }
    const noteParams = validateNoteParams(raw.noteParams, 'definePlugin.noteParams');
    if (noteParams) {
      result.noteParams = noteParams;
    }
    return result;
  }

  validateLocaleKeys(raw, 'definePlugin()');
  const localeMap: Record<string, SingleLocalePluginOptions> = {};
  for (const [locale, entry] of Object.entries(raw)) {
    if (!isRawRecord(entry)) {
      throw new Error(`definePlugin().${locale} must be an object.`);
    }
    localeMap[locale] = parseSingleLocaleEntry(entry, locale);
  }

  const defaultEntry = localeMap.default;
  const pickLocalizedText = (field: 'plugindesc' | 'author' | 'url' | 'help'): LocalizedDescription | undefined => {
    const defaultValue = defaultEntry?.[field];
    const extras: Record<string, string> = {};
    let hasAny = defaultValue !== undefined;
    for (const [locale, entry] of Object.entries(localeMap)) {
      if (locale === 'default') {
        continue;
      }
      const value = entry[field];
      if (value !== undefined) {
        extras[locale] = value;
        hasAny = true;
      }
    }
    if (!hasAny) {
      return undefined;
    }
    if (defaultValue === undefined) {
      const localesOnly = Object.keys(extras).join(', ');
      throw new Error(`definePlugin.${field} must be defined in the "default" locale (found only in: ${localesOnly}).`);
    }
    return { default: defaultValue, ...extras };
  };

  const result: MutablePluginOptions = {};
  const plugindesc = pickLocalizedText('plugindesc');
  if (plugindesc) {
    result.plugindesc = plugindesc;
  }
  const author = pickLocalizedText('author');
  if (author) {
    result.author = author;
  }
  const url = pickLocalizedText('url');
  if (url) {
    result.url = url;
  }
  const help = pickLocalizedText('help');
  if (help) {
    result.help = help;
  }
  if (defaultEntry?.base) {
    result.base = defaultEntry.base;
  }
  if (defaultEntry?.orderAfter) {
    result.orderAfter = defaultEntry.orderAfter;
  }
  if (defaultEntry?.orderBefore) {
    result.orderBefore = defaultEntry.orderBefore;
  }
  if (defaultEntry?.requiredAssets) {
    result.requiredAssets = defaultEntry.requiredAssets;
  }
  if (defaultEntry?.noteParams) {
    result.noteParams = defaultEntry.noteParams;
  }
  return result;
}

function validateFieldSchema(raw: unknown, fieldPath: string): EvaluatedFieldSchema {
  if (!isRawRecord(raw)) {
    throw new Error(`Invalid MZ parameter schema at "${fieldPath}": expected an MZAnnotationType schema.`);
  }
  const { mzType } = raw;
  if (typeof mzType !== 'string' || !mzType) {
    throw new Error(`Invalid MZ parameter schema at "${fieldPath}": expected an MZAnnotationType schema.`);
  }

  let options: Array<SelectChoice | Label> | undefined;
  if (mzType === 'select' && Array.isArray(raw.options)) {
    options = raw.options.map((choice, index): SelectChoice => {
      if (typeof choice === 'string') {
        return choice;
      }
      if (!isRawRecord(choice) || typeof choice.value !== 'string') {
        throw new Error(`Invalid select choice at "${fieldPath}.options[${index}]".`);
      }
      return {
        option: validateLabel(choice.option, `${fieldPath}.options[${index}].option`),
        value: choice.value,
      };
    });
  } else if (mzType === 'combo' && Array.isArray(raw.options)) {
    options = raw.options.map((choice, index) => validateLabel(choice, `${fieldPath}.options[${index}]`));
  }

  let items: EvaluatedFieldSchema | undefined;
  if (mzType.endsWith('[]')) {
    items = validateFieldSchema(raw.items, `${fieldPath}[]`);
  }

  let properties: EvaluatedParametersMap | undefined;
  if (STRUCT_TYPE_PATTERN.test(mzType)) {
    if (!isRawRecord(raw.properties)) {
      throw new Error(`Struct schema at "${fieldPath}" must define properties.`);
    }
    const parsedProps: MutableParametersMap = {};
    for (const [propKey, propSchema] of Object.entries(raw.properties)) {
      parsedProps[propKey] = validateFieldSchema(propSchema, `${fieldPath}.${propKey}`);
    }
    properties = parsedProps;
  }

  return {
    '~kind': typeof raw['~kind'] === 'string' ? raw['~kind'] : undefined,
    type: typeof raw.type === 'string' ? raw.type : undefined,
    mzType,
    text: raw.text !== undefined ? validateLabel(raw.text, `${fieldPath}.text`) : undefined,
    desc: raw.desc !== undefined ? validateLabel(raw.desc, `${fieldPath}.desc`) : undefined,
    parent: typeof raw.parent === 'string' ? raw.parent : undefined,
    default: raw.default !== undefined ? parseDefaultValue(raw.default, `${fieldPath}.default`) : undefined,
    dir: typeof raw.dir === 'string' ? raw.dir : undefined,
    min: typeof raw.min === 'number' ? raw.min : undefined,
    max: typeof raw.max === 'number' ? raw.max : undefined,
    minimum: typeof raw.minimum === 'number' ? raw.minimum : undefined,
    maximum: typeof raw.maximum === 'number' ? raw.maximum : undefined,
    exclusiveMinimum: typeof raw.exclusiveMinimum === 'number' ? raw.exclusiveMinimum : undefined,
    exclusiveMaximum: typeof raw.exclusiveMaximum === 'number' ? raw.exclusiveMaximum : undefined,
    minLength: typeof raw.minLength === 'number' ? raw.minLength : undefined,
    maxLength: typeof raw.maxLength === 'number' ? raw.maxLength : undefined,
    pattern: typeof raw.pattern === 'string' ? raw.pattern : undefined,
    multipleOf: typeof raw.multipleOf === 'number' ? raw.multipleOf : undefined,
    minItems: typeof raw.minItems === 'number' ? raw.minItems : undefined,
    maxItems: typeof raw.maxItems === 'number' ? raw.maxItems : undefined,
    uniqueItems: typeof raw.uniqueItems === 'boolean' ? raw.uniqueItems : undefined,
    format: typeof raw.format === 'string' ? raw.format : undefined,
    additionalProperties: typeof raw.additionalProperties === 'boolean' ? raw.additionalProperties : undefined,
    decimals: typeof raw.decimals === 'number' ? raw.decimals : undefined,
    enum: validateStringList(raw.enum, `${fieldPath}.enum`),
    on: raw.on !== undefined ? validateLabel(raw.on, `${fieldPath}.on`) : undefined,
    off: raw.off !== undefined ? validateLabel(raw.off, `${fieldPath}.off`) : undefined,
    options,
    items,
    properties,
  };
}

export function validateParametersSchema(raw: unknown, context = 'defineParameters()'): EvaluatedParametersMap {
  if (!isRawRecord(raw)) {
    throw new Error(`${context} expects a property map of MZAnnotationType schemas.`);
  }
  const result: MutableParametersMap = {};
  for (const [key, value] of Object.entries(raw)) {
    result[key] = validateFieldSchema(value, `${context}.${key}`);
  }
  return result;
}

export function validateCommandSchema(raw: unknown): EvaluatedCommand {
  if (!isRawRecord(raw)) {
    throw new Error('defineCommand() expects an options object.');
  }
  const { name } = raw;
  if (typeof name !== 'string' || !name.trim()) {
    throw new Error('defineCommand() requires a non-empty string "name".');
  }
  const text = raw.text !== undefined ? validateLabel(raw.text, `defineCommand(${name}).text`) : undefined;
  const desc = raw.desc !== undefined ? validateLabel(raw.desc, `defineCommand(${name}).desc`) : undefined;
  const args = raw.args !== undefined ? validateParametersSchema(raw.args, `defineCommand(${name}).args`) : undefined;
  return { name, text, desc, args };
}

function structSignature(properties: EvaluatedParametersMap): string {
  return JSON.stringify(
    Object.entries(properties).map(([key, field]) => [key, field.mzType, field.items ? field.items.mzType : undefined]),
  );
}

function isSelectChoiceObject(
  choice: SelectChoice | Label,
): choice is { readonly option: Label; readonly value: string } {
  return typeof choice === 'object' && choice !== null && 'option' in choice && 'value' in choice;
}

function collectStructsAndLocalesFromField(
  schema: EvaluatedFieldSchema,
  structs: Map<string, EvaluatedParametersMap>,
  locales: Set<string>,
  fieldPath: string,
): void {
  collectLabelLocales(schema.text, locales, `${fieldPath}.text`);
  collectLabelLocales(schema.desc, locales, `${fieldPath}.desc`);
  collectLabelLocales(schema.on, locales, `${fieldPath}.on`);
  collectLabelLocales(schema.off, locales, `${fieldPath}.off`);

  if (schema.mzType === 'select' && schema.options) {
    for (const [index, choice] of schema.options.entries()) {
      if (isSelectChoiceObject(choice)) {
        collectLabelLocales(choice.option, locales, `${fieldPath}.options[${index}].option`);
      }
    }
  } else if (schema.mzType === 'combo' && schema.options) {
    for (const [index, choice] of schema.options.entries()) {
      if (!isSelectChoiceObject(choice)) {
        collectLabelLocales(choice, locales, `${fieldPath}.options[${index}]`);
      }
    }
  }

  if (schema.mzType.endsWith('[]') && schema.items) {
    collectStructsAndLocalesFromField(schema.items, structs, locales, `${fieldPath}[]`);
  }

  const structMatch = STRUCT_TYPE_PATTERN.exec(schema.mzType);
  if (structMatch) {
    const structName = structMatch[1];
    if (!structName || /\s|\*\//.test(structName)) {
      throw new Error(`Invalid MZ struct name "${structName}" at "${fieldPath}".`);
    }
    const properties = schema.properties ?? {};
    const existing = structs.get(structName);
    if (existing) {
      if (structSignature(existing) !== structSignature(properties)) {
        throw new Error(`Conflicting struct definition for "${structName}" at "${fieldPath}".`);
      }
    } else {
      structs.set(structName, properties);
      for (const [propKey, propSchema] of Object.entries(properties)) {
        collectStructsAndLocalesFromField(propSchema, structs, locales, `struct<${structName}>.${propKey}`);
      }
    }
  }
}

function isDefaultRecord(value: SerializedDefaultValue | undefined): value is SerializedDefaultRecord {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isDefaultArray(value: SerializedDefaultValue | undefined): value is ReadonlyArray<SerializedDefaultValue> {
  return Array.isArray(value);
}

function serializeNestedValue(value: SerializedDefaultValue | undefined, schema: EvaluatedFieldSchema): string {
  const { mzType } = schema;
  if (mzType === 'boolean') {
    return value ? 'true' : 'false';
  }
  if (mzType === 'note') {
    return JSON.stringify(String(value ?? ''));
  }
  if (mzType === 'location') {
    const loc = isDefaultRecord(value) ? value : {};
    return JSON.stringify({
      mapId: String(loc.mapId ?? 0),
      x: String(loc.x ?? 0),
      y: String(loc.y ?? 0),
    });
  }
  if (mzType.endsWith('[]')) {
    const list = isDefaultArray(value) ? value : [];
    const itemSchema = schema.items;
    const serialized = itemSchema ? list.map((item) => serializeNestedValue(item, itemSchema)) : list.map(String);
    return JSON.stringify(serialized);
  }
  if (STRUCT_TYPE_PATTERN.test(mzType)) {
    const source = isDefaultRecord(value) ? value : {};
    const properties = schema.properties ?? {};
    const serialized: Record<string, string> = {};
    for (const [key, fieldSchema] of Object.entries(properties)) {
      if (fieldSchema.mzType === 'group') {
        continue;
      }
      const fieldValue = key in source ? source[key] : fieldSchema.default;
      serialized[key] = fieldValue === undefined ? '' : serializeNestedValue(fieldValue, fieldSchema);
    }
    return JSON.stringify(serialized);
  }
  return String(value ?? '');
}

function pushTag(lines: Array<string>, tag: string, value: string | undefined): void {
  if (value === undefined) {
    return;
  }
  const safe = escapeCommentText(value);
  const parts = safe.split(/\r?\n/);
  const first = parts[0] ?? '';
  lines.push(first ? `@${tag} ${first}` : `@${tag}`);
  for (let index = 1; index < parts.length; index++) {
    lines.push(parts[index] ?? '');
  }
}

function emitFieldTags(
  lines: Array<string>,
  tagName: 'param' | 'arg',
  key: string,
  schema: EvaluatedFieldSchema,
  locale: string | null,
): void {
  lines.push(`@${tagName} ${escapeCommentText(key)}`);
  if (schema.parent) {
    pushTag(lines, 'parent', schema.parent);
  }
  pushTag(lines, 'text', resolveLabel(schema.text, locale));
  pushTag(lines, 'desc', resolveLabel(schema.desc, locale));

  if (schema.mzType === 'group') {
    return;
  }

  lines.push(`@type ${escapeCommentText(schema.mzType)}`);
  emitEditorTags(lines, schema.items ?? schema, locale);
  if (schema.default !== undefined) {
    pushTag(lines, 'default', serializeNestedValue(schema.default, schema));
  }
}

function emitEditorTags(lines: Array<string>, schema: EvaluatedFieldSchema, locale: string | null): void {
  if (schema.mzType === 'file' && schema.dir !== undefined) {
    pushTag(lines, 'dir', schema.dir);
  }
  if (schema.mzType === 'number') {
    const min = schema.min ?? schema.minimum;
    const max = schema.max ?? schema.maximum;
    if (min !== undefined) {
      lines.push(`@min ${min}`);
    }
    if (max !== undefined) {
      lines.push(`@max ${max}`);
    }
    if (schema.decimals !== undefined) {
      lines.push(`@decimals ${schema.decimals}`);
    }
  }
  if (schema.mzType === 'boolean') {
    pushTag(lines, 'on', resolveLabel(schema.on, locale));
    pushTag(lines, 'off', resolveLabel(schema.off, locale));
  }
  if (schema.mzType === 'select' && schema.options) {
    for (const choice of schema.options) {
      if (typeof choice === 'string') {
        pushTag(lines, 'option', choice);
      } else if (isSelectChoiceObject(choice)) {
        pushTag(lines, 'option', resolveLabel(choice.option, locale));
        pushTag(lines, 'value', choice.value);
      }
    }
  }
  if (schema.mzType === 'combo' && schema.options) {
    for (const choice of schema.options) {
      if (!isSelectChoiceObject(choice)) {
        pushTag(lines, 'option', resolveLabel(choice, locale));
      }
    }
  }
}

function formatCommentBlock(header: string, lines: ReadonlyArray<string>): string {
  const body = lines.map((line) => (line ? ` * ${line}` : ' *')).join('\n');
  return `${header}\n${body}\n */`;
}

function emitPluginBlock(macros: CollectedPluginMacros, locale: string | null): string {
  const lines: Array<string> = ['@target MZ'];
  const { plugin, parameters, commands } = macros;

  if (plugin) {
    pushTag(lines, 'plugindesc', resolveLabel(plugin.plugindesc, locale));
    pushTag(lines, 'author', resolveLabel(plugin.author, locale));
    pushTag(lines, 'url', resolveLabel(plugin.url, locale));
    for (const base of plugin.base ?? []) {
      pushTag(lines, 'base', base);
    }
    for (const orderAfter of plugin.orderAfter ?? []) {
      pushTag(lines, 'orderAfter', orderAfter);
    }
    for (const orderBefore of plugin.orderBefore ?? []) {
      pushTag(lines, 'orderBefore', orderBefore);
    }
    for (const asset of plugin.requiredAssets ?? []) {
      pushTag(lines, 'requiredAssets', asset);
    }
    for (const noteParam of plugin.noteParams ?? []) {
      lines.push('');
      pushTag(lines, 'noteParam', noteParam.param);
      pushTag(lines, 'noteDir', noteParam.dir);
      pushTag(lines, 'noteType', noteParam.type ?? 'file');
      pushTag(lines, 'noteData', noteParam.data);
    }
  }

  if (parameters) {
    for (const [key, schema] of Object.entries(parameters)) {
      lines.push('');
      emitFieldTags(lines, 'param', key, schema, locale);
    }
  }

  for (const command of commands) {
    lines.push('', `@command ${escapeCommentText(command.name)}`);
    pushTag(lines, 'text', resolveLabel(command.text, locale));
    pushTag(lines, 'desc', resolveLabel(command.desc, locale));
    if (command.args) {
      for (const [argKey, argSchema] of Object.entries(command.args)) {
        lines.push('');
        emitFieldTags(lines, 'arg', argKey, argSchema, locale);
      }
    }
  }

  const helpText = resolveLabel(plugin?.help, locale);
  if (helpText !== undefined) {
    const safeHelp = escapeCommentText(helpText);
    const helpLines = safeHelp.split(/\r?\n/);
    lines.push('', '@help', ...helpLines);
  }

  const header = locale === null ? '/*:' : `/*:${locale}`;
  return formatCommentBlock(header, lines);
}

function emitStructBlock(name: string, properties: EvaluatedParametersMap, locale: string | null): string {
  const lines: Array<string> = [];
  const entries = Object.entries(properties);
  for (const [index, [key, schema]] of entries.entries()) {
    if (index > 0) {
      lines.push('');
    }
    emitFieldTags(lines, 'param', key, schema, locale);
  }
  const header = locale === null ? `/*~struct~${name}:` : `/*~struct~${name}:${locale}`;
  return formatCommentBlock(header, lines);
}

/**
 * Compiles collected OpenMZ plugin macros into standard RPG Maker MZ header comment blocks.
 */
export function emitPluginBanner(macros: CollectedPluginMacros): string {
  const locales = new Set<string>();
  const structs = new Map<string, EvaluatedParametersMap>();

  if (macros.plugin) {
    collectLabelLocales(macros.plugin.plugindesc, locales, 'definePlugin.plugindesc');
    collectLabelLocales(macros.plugin.author, locales, 'definePlugin.author');
    collectLabelLocales(macros.plugin.url, locales, 'definePlugin.url');
    collectLabelLocales(macros.plugin.help, locales, 'definePlugin.help');
  }

  if (macros.parameters) {
    for (const [key, schema] of Object.entries(macros.parameters)) {
      collectStructsAndLocalesFromField(schema, structs, locales, `defineParameters.${key}`);
    }
  }

  for (const command of macros.commands) {
    collectLabelLocales(command.text, locales, `defineCommand(${command.name}).text`);
    collectLabelLocales(command.desc, locales, `defineCommand(${command.name}).desc`);
    if (command.args) {
      for (const [argKey, argSchema] of Object.entries(command.args)) {
        collectStructsAndLocalesFromField(argSchema, structs, locales, `defineCommand(${command.name}).args.${argKey}`);
      }
    }
  }

  const orderedLocales: Array<string | null> = [null, ...[...locales].sort()];
  const blocks: Array<string> = [];

  for (const locale of orderedLocales) {
    blocks.push(emitPluginBlock(macros, locale));
  }

  for (const [structName, properties] of structs) {
    for (const locale of orderedLocales) {
      blocks.push(emitStructBlock(structName, properties, locale));
    }
  }

  return blocks.join('\n');
}
