import type {
  Static,
  TArray,
  TArrayOptions,
  TNumberOptions,
  TObject,
  TObjectOptions,
  TSchema,
  TSchemaOptions,
  TStringOptions,
} from 'typebox';
import { Type } from 'typebox';
import { Value } from 'typebox/value';
import { resolvePluginName } from './index.ts';

export interface LocalizedDescription {
  readonly default: string;
  readonly [locale: string]: string;
}

export type Label = string | LocalizedDescription;

export interface CustomOptions {
  text?: Label;
  desc?: Label;
  parent?: string;
}

type Options<Value, SchemaOptions = TSchemaOptions> = CustomOptions & SchemaOptions & { default?: Value };

/**
 * A bare `@option` is its own value; a translated label can use a stable `@value`.
 */
export type SelectChoice<Value extends string> = Value | { option: Label; value: Value };

function withOptions<Schema extends TSchema, Kind extends string, Opt extends CustomOptions>(
  schema: Schema,
  mzType: Kind,
  options: Opt,
) {
  return Type.With(schema, { ...options, mzType });
}

function databaseId<Kind extends string>(mzType: Kind) {
  return (options: Options<number, TNumberOptions> = {}) => withOptions(Type.Integer(), mzType, options);
}

// Schemas describe decoded plugin values, not PluginManager's serialized strings.
function createLocationSchema() {
  return Type.Object({
    mapId: Type.Integer({ default: 0 }),
    x: Type.Integer({ default: 0 }),
    y: Type.Integer({ default: 0 }),
  });
}

type LocationSchema = ReturnType<typeof createLocationSchema>;

export const MZAnnotationType = {
  String(options: Options<string, TStringOptions> = {}) {
    return withOptions(Type.String(), 'string', options);
  },
  MultilineString(options: Options<string, TStringOptions> = {}) {
    return withOptions(Type.String(), 'multiline_string', options);
  },
  Note(options: Options<string, TStringOptions> = {}) {
    return withOptions(Type.String(), 'note', options);
  },
  File(options: Options<string, TStringOptions> & { dir?: string } = {}) {
    return withOptions(Type.String(), 'file', options);
  },
  Number(options: Options<number, TNumberOptions> & { min?: number; max?: number; decimals?: number } = {}) {
    return withOptions(Type.Number(), 'number', {
      ...options,
      ...(options.min !== undefined && { minimum: options.min }),
      ...(options.max !== undefined && { maximum: options.max }),
    });
  },
  Boolean(options: Options<boolean> & { on?: Label; off?: Label } = {}) {
    return withOptions(Type.Boolean(), 'boolean', options);
  },
  Select<const Value extends string>(choices: ReadonlyArray<SelectChoice<Value>>, options?: Options<NoInfer<Value>>) {
    const values = choices.map((choice) => (typeof choice === 'string' ? choice : choice.value));
    return withOptions(Type.Enum(values), 'select', { ...options, options: choices });
  },
  Combo(choices: ReadonlyArray<Label>, options?: Options<string, TStringOptions>) {
    return withOptions(Type.String(), 'combo', { ...options, options: choices });
  },
  Actor: databaseId('actor'),
  Class: databaseId('class'),
  Skill: databaseId('skill'),
  Item: databaseId('item'),
  Weapon: databaseId('weapon'),
  Armor: databaseId('armor'),
  Enemy: databaseId('enemy'),
  Troop: databaseId('troop'),
  State: databaseId('state'),
  Animation: databaseId('animation'),
  Tileset: databaseId('tileset'),
  CommonEvent: databaseId('common_event'),
  Map: databaseId('map'),
  Icon: databaseId('icon'),
  Location(options: Options<Static<LocationSchema>, TObjectOptions> = {}) {
    return withOptions(createLocationSchema(), 'location', options);
  },
  Switch: databaseId('switch'),
  Variable: databaseId('variable'),
  Array<Item extends MZAnnotationType.TSchema, Kind extends string>(
    item: Item & { readonly mzType: Kind },
    options: Options<Array<MZAnnotationType.Static<Item>>, TArrayOptions> = {},
  ) {
    return withOptions(Type.Array(item), `${item.mzType}[]`, options);
  },
  Struct<Name extends string, Properties extends MZAnnotationType.TProperties>(
    name: Name,
    properties: Properties,
    options: Options<MZAnnotationType.Static<Properties>, TObjectOptions> = {},
  ) {
    return withOptions(Type.Object(properties), `struct<${name}>`, options);
  },
  Group(options: CustomOptions = {}) {
    return withOptions(Type.Never(), 'group', options);
  },
};

export declare namespace MZAnnotationType {
  interface TSchema extends Type.TSchema {
    readonly '~kind': string;
    readonly mzType: string;
  }

  type TProperties = Record<string, TSchema>;

  type NonGroupKeys<Properties extends TProperties> = {
    [Key in keyof Properties]: Properties[Key] extends { readonly mzType: 'group' } ? never : Key;
  }[keyof Properties];

  type StaticValue<Schema extends Type.TSchema> =
    Schema extends TArray<infer Item extends Type.TSchema>
      ? Array<StaticValue<Item>>
      : Schema extends TObject<infer Nested extends TProperties>
        ? StaticProperties<Nested>
        : Type.Static<Schema>;

  type StaticProperties<Properties extends TProperties> = {
    [Key in NonGroupKeys<Properties>]: StaticValue<Properties[Key]>;
  };

  type Static<Definition extends TSchema | TProperties> = Definition extends TProperties
    ? StaticProperties<Definition>
    : Definition extends TSchema
      ? StaticValue<Definition>
      : never;
}

export type NoteDataType =
  | 'actors'
  | 'classes'
  | 'skills'
  | 'items'
  | 'weapons'
  | 'armors'
  | 'enemies'
  | 'states'
  | 'tilesets'
  | 'maps'
  | 'events';

export interface NoteParamOption {
  readonly param: string;
  readonly dir: string;
  readonly type?: 'file';
  readonly data: NoteDataType;
}

export interface SingleLocalePluginOptions {
  plugindesc?: string;
  author?: string;
  url?: string;
  help?: string;
  base?: ReadonlyArray<string>;
  orderAfter?: ReadonlyArray<string>;
  orderBefore?: ReadonlyArray<string>;
  requiredAssets?: ReadonlyArray<string>;
  noteParams?: ReadonlyArray<NoteParamOption>;
}

export interface PluginOptions {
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

export interface LocalizedPluginOptions {
  readonly default: SingleLocalePluginOptions;
  readonly [locale: string]: SingleLocalePluginOptions;
}

export type DefinePluginInput = PluginOptions | LocalizedPluginOptions;

export interface DefineCommandOptions<Args extends MZAnnotationType.TProperties | undefined = undefined> {
  name: string;
  text?: Label;
  desc?: Label;
  args?: Args;
  handler: Args extends MZAnnotationType.TProperties
    ? (this: Game_Interpreter, args: MZAnnotationType.Static<Args>) => void
    : (this: Game_Interpreter) => void;
}

type FallbackValue = string | number | boolean | null | undefined | ReadonlyArray<FallbackValue> | FallbackRecord;

interface FallbackRecord {
  readonly [key: string]: FallbackValue;
}

interface FallbackSchema extends TSchema {
  readonly '~kind'?: string;
  readonly type?: string;
  readonly mzType?: string;
  readonly default?: FallbackValue;
  readonly enum?: ReadonlyArray<string>;
  readonly minimum?: number;
  readonly items?: FallbackSchema;
  readonly properties?: Readonly<Record<string, FallbackSchema>>;
  readonly required?: ReadonlyArray<string>;
}

interface MutableFallbackSchema {
  '~kind'?: string;
  type?: string;
  mzType?: string;
  default?: FallbackValue;
  enum?: ReadonlyArray<string>;
  minimum?: number;
  items?: FallbackSchema;
  properties?: Readonly<Record<string, FallbackSchema>>;
  required?: ReadonlyArray<string>;
}

function isRecord(value: unknown): value is FallbackRecord {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function normalizeFallbackSchema(schema: FallbackSchema): FallbackSchema | null {
  if (schema.mzType === 'group') {
    return null;
  }
  const next: MutableFallbackSchema = { ...schema };
  if (schema.items) {
    const item = normalizeFallbackSchema(schema.items);
    if (item) {
      next.items = item;
    }
  }
  if (schema.properties) {
    const props: Record<string, FallbackSchema> = {};
    const required: Array<string> = [];
    for (const [key, field] of Object.entries(schema.properties)) {
      const normalized = normalizeFallbackSchema(field);
      if (normalized) {
        props[key] = normalized;
        required.push(key);
      }
    }
    next.properties = props;
    next.required = required;
  }
  if (next.default === undefined) {
    if (next.enum && next.enum.length > 0) {
      next.default = next.enum[0];
    } else if (next.type === 'string') {
      next.default = '';
    } else if (next.type === 'number' || next.type === 'integer') {
      next.default = next.minimum !== undefined && next.minimum > 0 ? next.minimum : 0;
    } else if (next.type === 'boolean') {
      next.default = false;
    } else if (next.type === 'array') {
      next.default = [];
    } else if (next.type === 'object') {
      next.default = {};
    }
  }
  return next;
}

function unwrapFallbackValue(raw: unknown, schema: FallbackSchema): FallbackValue {
  if (schema.mzType === 'note') {
    if (typeof raw !== 'string') {
      return undefined;
    }
    try {
      const parsed: unknown = JSON.parse(raw);
      return typeof parsed === 'string' ? parsed : raw;
    } catch {
      return raw;
    }
  }
  if (schema.type === 'number' || schema.type === 'integer' || schema.type === 'boolean') {
    if (typeof raw === 'string' && raw.trim() === '') {
      return undefined;
    }
    return typeof raw === 'string' || typeof raw === 'number' || typeof raw === 'boolean' ? raw : undefined;
  }
  if (schema.type === 'object') {
    let source: unknown = raw;
    if (typeof source === 'string') {
      const trimmed = source.trim();
      if (!trimmed) {
        return undefined;
      }
      source = JSON.parse(trimmed);
    }
    if (!isRecord(source)) {
      return undefined;
    }
    if (!schema.properties) {
      return source;
    }
    const next: Record<string, FallbackValue> = {};
    for (const [key, field] of Object.entries(schema.properties)) {
      if (key in source) {
        const value = unwrapFallbackValue(source[key], field);
        if (value !== undefined) {
          next[key] = value;
        }
      }
    }
    return next;
  }
  if (schema.type === 'array') {
    let source: unknown = raw;
    if (typeof source === 'string') {
      const trimmed = source.trim();
      if (!trimmed) {
        return undefined;
      }
      source = JSON.parse(trimmed);
    }
    if (!Array.isArray(source)) {
      return undefined;
    }
    const { items } = schema;
    if (!items) {
      return [];
    }
    return source.map((item) => unwrapFallbackValue(item, items));
  }
  return typeof raw === 'string' || typeof raw === 'number' || typeof raw === 'boolean' || raw === null
    ? raw
    : undefined;
}

function parseUncompiled<T>(properties: MZAnnotationType.TProperties, rawParameters: unknown): T {
  const normalizedProps: Record<string, FallbackSchema> = {};
  const required: Array<string> = [];
  for (const [key, field] of Object.entries(properties)) {
    const normalized = normalizeFallbackSchema(field);
    if (normalized) {
      normalizedProps[key] = normalized;
      required.push(key);
    }
  }
  const objectSchema: FallbackSchema = {
    '~kind': 'Object',
    type: 'object',
    properties: normalizedProps,
    required,
    default: {},
  };
  const unwrapped = unwrapFallbackValue(isRecord(rawParameters) ? rawParameters : {}, objectSchema) ?? {};
  const defaulted = Value.Default(objectSchema, Value.Clone(unwrapped));
  const converted = Value.Convert(objectSchema, defaulted);
  const cleaned = Value.Clean(objectSchema, converted);
  Value.Assert(objectSchema, cleaned);
  // Dev/test fallback validates `cleaned` via TypeBox matching `T`.
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion
  return cleaned as T;
}

/**
 * Compile-time macro declaring RPG Maker MZ plugin header metadata.
 * Completely erased during plugin builds.
 */
export function definePlugin(_options: DefinePluginInput): void {
  // Compile-time macro; no runtime behavior.
}

/**
 * Compile-time macro declaring RPG Maker MZ plugin parameters.
 * Compiled to specialized zero-dependency JS parsing/validation code during plugin builds.
 */
export function defineParameters<Parameters extends MZAnnotationType.TProperties>(
  parameters: Parameters,
): MZAnnotationType.Static<Parameters> {
  const raw =
    typeof PluginManager !== 'undefined' && typeof PluginManager.parameters === 'function'
      ? PluginManager.parameters(resolvePluginName(''))
      : undefined;
  return parseUncompiled<MZAnnotationType.Static<Parameters>>(parameters, raw);
}

/**
 * Compile-time macro declaring an RPG Maker MZ plugin command and registering its runtime handler.
 * Compiled to specialized zero-dependency JS registration/validation code during plugin builds.
 */
export function defineCommand<Args extends MZAnnotationType.TProperties | undefined = undefined>(
  options: DefineCommandOptions<Args>,
): void {
  if (typeof PluginManager === 'undefined' || typeof PluginManager.registerCommand !== 'function') {
    return;
  }
  const pluginName = resolvePluginName('');
  const { args, handler } = options;
  PluginManager.registerCommand(pluginName, options.name, function (this: Game_Interpreter, rawArgs) {
    // Dev/test fallback dispatches zero-arg or parsed-arg handler matching `options.args`.
    // oxlint-disable-next-line typescript/no-unsafe-type-assertion
    const parsed = (args ? parseUncompiled(args, rawArgs) : undefined) as never;
    handler.call(this, parsed);
  });
}
