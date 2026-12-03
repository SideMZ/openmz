import type { XSchema } from 'typebox/schema';
import type {
  EvaluatedFieldSchema,
  EvaluatedParametersMap,
  SerializedDefaultRecord,
  SerializedDefaultValue,
} from './types.ts';
import Schema from 'typebox/schema';

const INTEGER_MZ_TYPES = new Set([
  'actor',
  'class',
  'skill',
  'item',
  'weapon',
  'armor',
  'enemy',
  'troop',
  'state',
  'animation',
  'tileset',
  'common_event',
  'map',
  'icon',
  'switch',
  'variable',
]);

interface JsonSchemaObject {
  type?: string;
  enum?: ReadonlyArray<string>;
  minimum?: number;
  maximum?: number;
  exclusiveMinimum?: number;
  exclusiveMaximum?: number;
  minLength?: number;
  maxLength?: number;
  pattern?: string;
  multipleOf?: number;
  minItems?: number;
  maxItems?: number;
  uniqueItems?: boolean;
  format?: string;
  additionalProperties?: boolean;
  items?: JsonSchemaObject;
  properties?: Record<string, JsonSchemaObject>;
  required?: Array<string>;
}

type DecodeHelperName = '__num' | '__bool' | '__note' | '__obj' | '__arr';

const DECODE_HELPERS: Readonly<Record<DecodeHelperName, string>> = {
  __num: `const __num = (v, d) => (v === undefined || v === null || (typeof v === 'string' && v.trim() === '') ? d : Number(v));`,
  __bool: `const __bool = (v, d) => (v === true || v === 'true' ? true : v === false || v === 'false' ? false : d);`,
  __note: `const __note = (v, d) => { if (typeof v !== 'string') return d; try { const p = JSON.parse(v); return typeof p === 'string' ? p : v; } catch { return v; } };`,
  __obj: `const __obj = (v) => { const o = typeof v === 'string' && v.trim() !== '' ? JSON.parse(v) : v; return typeof o === 'object' && o !== null && !Array.isArray(o) ? o : {}; };`,
  __arr: `const __arr = (v) => { const a = typeof v === 'string' && v.trim() !== '' ? JSON.parse(v) : v; return Array.isArray(a) ? a : null; };`,
};

interface ParametersDecodeResult {
  literal: string;
  helpers: Set<DecodeHelperName>;
  hasFields: boolean;
}

function isDefaultRecord(value: SerializedDefaultValue | undefined): value is SerializedDefaultRecord {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isDefaultArray(value: SerializedDefaultValue | undefined): value is ReadonlyArray<SerializedDefaultValue> {
  return Array.isArray(value);
}

function isRegExpValue(value: unknown): value is RegExp {
  return Object.prototype.toString.call(value) === '[object RegExp]';
}

function propertyAccess(objectExpr: string, key: string): string {
  return /^[A-Za-z_$][A-Za-z0-9_$]*$/.test(key) ? `${objectExpr}.${key}` : `${objectExpr}[${JSON.stringify(key)}]`;
}

function serializeExternalVariable(value: unknown): string {
  if (isRegExpValue(value)) {
    return `/${value.source}/${value.flags}`;
  }
  if (typeof value === 'function') {
    return value.toString();
  }
  return JSON.stringify(value);
}

function toJsonSchemaField(schema: EvaluatedFieldSchema, fieldPath: string): JsonSchemaObject | null {
  const { mzType } = schema;
  if (mzType === 'group') {
    return null;
  }

  if (mzType === 'location') {
    return {
      type: 'object',
      properties: {
        mapId: { type: 'integer' },
        x: { type: 'integer' },
        y: { type: 'integer' },
      },
      required: ['mapId', 'x', 'y'],
    };
  }

  const next: JsonSchemaObject = {};
  if (mzType.endsWith('[]')) {
    if (!schema.items) {
      throw new Error(`Invalid MZ array schema at "${fieldPath}": missing items schema.`);
    }
    const itemSchema = toJsonSchemaField(schema.items, `${fieldPath}[]`);
    if (!itemSchema) {
      throw new Error(`Array items cannot use group schema at "${fieldPath}".`);
    }
    next.type = 'array';
    next.items = itemSchema;
  } else if (mzType.startsWith('struct<') && mzType.endsWith('>')) {
    const props: Record<string, JsonSchemaObject> = {};
    const required: Array<string> = [];
    for (const [key, fieldSchema] of Object.entries(schema.properties ?? {})) {
      const converted = toJsonSchemaField(fieldSchema, `${fieldPath}.${key}`);
      if (converted) {
        props[key] = converted;
        required.push(key);
      }
    }
    next.type = 'object';
    next.properties = props;
    next.required = required;
  } else if (mzType === 'select') {
    next.type = 'string';
    if (schema.enum !== undefined) {
      next.enum = schema.enum;
    }
  } else if (mzType === 'boolean') {
    next.type = 'boolean';
  } else if (INTEGER_MZ_TYPES.has(mzType) || schema.type === 'integer') {
    next.type = 'integer';
  } else if (mzType === 'number') {
    next.type = 'number';
  } else {
    next.type = 'string';
  }

  const minimum = schema.minimum ?? schema.min;
  if (minimum !== undefined) {
    next.minimum = minimum;
  }
  const maximum = schema.maximum ?? schema.max;
  if (maximum !== undefined) {
    next.maximum = maximum;
  }
  if (schema.exclusiveMinimum !== undefined) {
    next.exclusiveMinimum = schema.exclusiveMinimum;
  }
  if (schema.exclusiveMaximum !== undefined) {
    next.exclusiveMaximum = schema.exclusiveMaximum;
  }
  if (schema.minLength !== undefined) {
    next.minLength = schema.minLength;
  }
  if (schema.maxLength !== undefined) {
    next.maxLength = schema.maxLength;
  }
  if (schema.pattern !== undefined) {
    next.pattern = schema.pattern;
  }
  if (schema.multipleOf !== undefined) {
    next.multipleOf = schema.multipleOf;
  }
  if (schema.minItems !== undefined) {
    next.minItems = schema.minItems;
  }
  if (schema.maxItems !== undefined) {
    next.maxItems = schema.maxItems;
  }
  if (schema.uniqueItems !== undefined) {
    next.uniqueItems = schema.uniqueItems;
  }
  if (schema.format !== undefined) {
    next.format = schema.format;
  }
  if (schema.additionalProperties !== undefined) {
    next.additionalProperties = schema.additionalProperties;
  }

  return next;
}

function toJsonSchemaObject(properties: EvaluatedParametersMap, prefix = ''): XSchema | null {
  const props: Record<string, JsonSchemaObject> = {};
  const required: Array<string> = [];
  for (const [key, fieldSchema] of Object.entries(properties)) {
    const fieldPath = prefix ? `${prefix}.${key}` : key;
    const converted = toJsonSchemaField(fieldSchema, fieldPath);
    if (converted) {
      props[key] = converted;
      required.push(key);
    }
  }
  if (required.length === 0) {
    return null;
  }
  return {
    type: 'object',
    properties: props,
    required,
  };
}

function emitSchemaBuildValidator(schema: XSchema, errorLabel: string): string {
  const build = Schema.Build(schema);
  const external = build.External();
  const functionsCode = build.Functions().join(';\n');
  const entry = build.Entry();
  const parts: Array<string> = [];

  if (external.variables.length > 0) {
    const serialized = external.variables.map((variable) => serializeExternalVariable(variable)).join(', ');
    parts.push(`const ${external.identifier} = [${serialized}];`);
  }
  if (functionsCode.includes('Hashing.Hash')) {
    parts.push('const Hashing = { Hash: (v) => JSON.stringify(v) };');
  }
  if (functionsCode) {
    parts.push(`${functionsCode};`);
  }
  parts.push(`if (!${entry}) throw new RangeError(${JSON.stringify(`Invalid ${errorLabel}.`)});`);
  return parts.join(' ');
}

function emitFieldDecodeExpr(
  rawExpr: string,
  schema: EvaluatedFieldSchema,
  defaultOverride: SerializedDefaultValue | undefined,
  helpers: Set<DecodeHelperName>,
  depth: number,
): string {
  const { mzType } = schema;
  const effectiveDefault = defaultOverride ?? schema.default;

  if (mzType.endsWith('[]')) {
    if (!schema.items) {
      return '[]';
    }
    helpers.add('__arr');
    const a = `__a${depth}`;
    const item = `__i${depth}`;
    const fallbackList = isDefaultArray(effectiveDefault) ? effectiveDefault : [];
    const itemExpr = emitFieldDecodeExpr(item, schema.items, undefined, helpers, depth + 1);
    return `((${a}) => (${a} ? ${a}.map((${item}) => ${itemExpr}) : ${JSON.stringify(fallbackList)}))(__arr(${rawExpr}))`;
  }

  if (mzType === 'location') {
    helpers.add('__obj');
    helpers.add('__num');
    const o = `__o${depth}`;
    const locDefault = isDefaultRecord(effectiveDefault) ? effectiveDefault : {};
    const mapIdDefault = typeof locDefault.mapId === 'number' ? locDefault.mapId : 0;
    const xDefault = typeof locDefault.x === 'number' ? locDefault.x : 0;
    const yDefault = typeof locDefault.y === 'number' ? locDefault.y : 0;
    return `((${o}) => ({ mapId: __num(${o}.mapId, ${mapIdDefault}), x: __num(${o}.x, ${xDefault}), y: __num(${o}.y, ${yDefault}) }))(__obj(${rawExpr}))`;
  }

  if (mzType.startsWith('struct<') && mzType.endsWith('>')) {
    helpers.add('__obj');
    const o = `__o${depth}`;
    const structDefault = isDefaultRecord(effectiveDefault) ? effectiveDefault : undefined;
    const fields: Array<string> = [];
    for (const [key, fieldSchema] of Object.entries(schema.properties ?? {})) {
      if (fieldSchema.mzType === 'group') {
        continue;
      }
      const fieldDefault = structDefault && key in structDefault ? structDefault[key] : undefined;
      const expr = emitFieldDecodeExpr(propertyAccess(o, key), fieldSchema, fieldDefault, helpers, depth + 1);
      fields.push(`${JSON.stringify(key)}: ${expr}`);
    }
    return `((${o}) => ({ ${fields.join(', ')} }))(__obj(${rawExpr}))`;
  }

  if (mzType === 'boolean') {
    helpers.add('__bool');
    const fallback = typeof effectiveDefault === 'boolean' ? effectiveDefault : false;
    return `__bool(${rawExpr}, ${fallback})`;
  }

  if (mzType === 'number' || INTEGER_MZ_TYPES.has(mzType)) {
    helpers.add('__num');
    const minimum = schema.minimum ?? schema.min;
    const fallback =
      typeof effectiveDefault === 'number' ? effectiveDefault : minimum !== undefined && minimum > 0 ? minimum : 0;
    return `__num(${rawExpr}, ${fallback})`;
  }

  if (mzType === 'note') {
    helpers.add('__note');
    const fallback = typeof effectiveDefault === 'string' ? effectiveDefault : '';
    return `__note(${rawExpr}, ${JSON.stringify(fallback)})`;
  }

  if (mzType === 'select') {
    const allowed = schema.enum ?? [];
    const fallback = typeof effectiveDefault === 'string' ? effectiveDefault : (allowed[0] ?? '');
    if (allowed.includes('')) {
      return `typeof ${rawExpr} === 'string' ? ${rawExpr} : ${JSON.stringify(fallback)}`;
    }
    return `typeof ${rawExpr} === 'string' && ${rawExpr} !== '' ? ${rawExpr} : ${JSON.stringify(fallback)}`;
  }

  const fallback = typeof effectiveDefault === 'string' ? effectiveDefault : '';
  return `typeof ${rawExpr} === 'string' ? ${rawExpr} : ${JSON.stringify(fallback)}`;
}

function emitParametersDecode(sourceVar: string, properties: EvaluatedParametersMap): ParametersDecodeResult {
  const helpers = new Set<DecodeHelperName>();
  const entries: Array<string> = [];
  for (const [key, schema] of Object.entries(properties)) {
    if (schema.mzType === 'group') {
      continue;
    }
    const expr = emitFieldDecodeExpr(propertyAccess(sourceVar, key), schema, undefined, helpers, 0);
    entries.push(`${JSON.stringify(key)}: ${expr}`);
  }
  return {
    literal: `{ ${entries.join(', ')} }`,
    helpers,
    hasFields: entries.length > 0,
  };
}

function emitHelperDeclarations(helpers: ReadonlySet<DecodeHelperName>): string {
  return [...helpers].map((name) => DECODE_HELPERS[name]).join(' ');
}

/**
 * Emits AOT JavaScript that decodes RPG Maker MZ plugin parameters and validates them via TypeBox `Schema.Build`.
 */
export function emitReadParametersCode(
  fallbackPluginName: string,
  properties: EvaluatedParametersMap,
  resolveHelperName: string,
): string {
  const jsonSchema = toJsonSchemaObject(properties);
  const { literal, helpers, hasFields } = emitParametersDecode('__p', properties);
  if (!hasFields || !jsonSchema) {
    return '({})';
  }
  const helperCode = emitHelperDeclarations(helpers);
  const validatorCode = emitSchemaBuildValidator(jsonSchema, `plugin parameters for "${fallbackPluginName}"`);
  return `(() => { ${helperCode} const __p = typeof PluginManager !== 'undefined' && typeof PluginManager.parameters === 'function' ? PluginManager.parameters(${resolveHelperName}(${JSON.stringify(fallbackPluginName)})) : {}; const value = ${literal}; ${validatorCode} return value; })()`;
}

/**
 * Emits AOT JavaScript that registers an RPG Maker MZ plugin command with decoding and TypeBox `Schema.Build` validation.
 */
export function emitRegisterCommandCode(
  fallbackPluginName: string,
  commandName: string,
  args: EvaluatedParametersMap | undefined,
  handlerExpr: string,
  resolveHelperName: string,
): string {
  const nameExpr = `${resolveHelperName}(${JSON.stringify(fallbackPluginName)})`;
  if (!args) {
    return `(() => { if (typeof PluginManager !== 'undefined' && typeof PluginManager.registerCommand === 'function') { PluginManager.registerCommand(${nameExpr}, ${JSON.stringify(commandName)}, function () { (${handlerExpr}).call(this); }); } })()`;
  }
  const jsonSchema = toJsonSchemaObject(args, commandName);
  const { literal, helpers, hasFields } = emitParametersDecode('__p', args);
  if (!hasFields || !jsonSchema) {
    return `(() => { if (typeof PluginManager !== 'undefined' && typeof PluginManager.registerCommand === 'function') { PluginManager.registerCommand(${nameExpr}, ${JSON.stringify(commandName)}, function () { (${handlerExpr}).call(this, {}); }); } })()`;
  }
  const helperCode = emitHelperDeclarations(helpers);
  const validatorCode = emitSchemaBuildValidator(jsonSchema, `arguments for command "${commandName}"`);
  return `(() => { if (typeof PluginManager !== 'undefined' && typeof PluginManager.registerCommand === 'function') { ${helperCode} PluginManager.registerCommand(${nameExpr}, ${JSON.stringify(commandName)}, function (__raw) { const __p = typeof __raw === 'object' && __raw !== null ? __raw : {}; const value = ${literal}; ${validatorCode} (${handlerExpr}).call(this, value); }); } })()`;
}
