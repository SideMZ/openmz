import { Type } from 'typebox';
import type {
  Static,
  TArray,
  TBoolean,
  TEnum,
  TEnumValue,
  TInteger,
  TNull,
  TNumber,
  TObject,
  TProperties,
  TSchema,
  TString,
  TUnion,
} from 'typebox';
import { Format } from 'typebox/format';
import { Guard } from 'typebox/guard';
import { Check, Create, Errors } from 'typebox/value';
import { resolveResourceUri } from '../resource/uri.ts';
import { checkContainers, isJsonValue } from '../schema/schema.ts';
import type { JsonValue } from '../schema/schema.ts';

export type NodeExports = Readonly<Record<string, TSchema>>;

export type ExportedProps<T extends NodeExports> = {
  -readonly [K in keyof T]: Static<T[K]>;
};

export interface EditorResourceMeta {
  readonly kind?: 'texture' | 'atlas' | 'json' | 'scene' | (string & {});
  readonly accept?: ReadonlyArray<string>;
}

export interface EditorFieldMeta {
  readonly group?: string;
  readonly order?: number;
  readonly widget?: 'slider' | 'angle' | 'color' | 'resource' | 'rect' | 'multiline' | (string & {});
  readonly step?: number;
  readonly unit?: string;
  readonly resource?: EditorResourceMeta;
  readonly readOnly?: boolean;
  readonly hidden?: boolean;
}

export interface PropMetaOptions<T = JsonValue> extends EditorFieldMeta {
  readonly title?: string;
  readonly description?: string;
  readonly default?: T;
  normalize?(this: void, value: T): T;
  validate?(this: void, value: T, propertyName: string, nodeType: string): void;
}

export interface PropNumberOptions extends PropMetaOptions<number> {
  readonly min?: number;
  readonly max?: number;
  readonly multipleOf?: number;
}

export interface PropStringOptions extends PropMetaOptions<string> {
  readonly minLength?: number;
  readonly maxLength?: number;
  readonly pattern?: string;
}

export interface PropResourceOptions extends Omit<PropMetaOptions<string>, 'widget' | 'resource'> {
  readonly kind?: EditorResourceMeta['kind'];
  readonly accept?: ReadonlyArray<string>;
}

interface MutableEditorFieldMeta {
  group?: string;
  order?: number;
  widget?: EditorFieldMeta['widget'];
  step?: number;
  unit?: string;
  resource?: EditorResourceMeta;
  readOnly?: boolean;
  hidden?: boolean;
}

interface MutableEditorResourceMeta {
  kind?: EditorResourceMeta['kind'];
  accept?: ReadonlyArray<string>;
}

type NumberSchemaOptions = {
  minimum?: number;
  maximum?: number;
  multipleOf?: number;
};

type StringSchemaOptions = {
  minLength?: number;
  maxLength?: number;
  pattern?: string;
};

type SchemaMetaPatch = {
  title?: string;
  description?: string;
  default?: unknown;
  'x-editor'?: EditorFieldMeta;
};

interface PropRuntime {
  readonly fastCheck?: (value: unknown, propertyName: string, nodeType: string) => JsonValue;
  readonly normalize?: (value: JsonValue) => JsonValue;
}

const propRuntimes = new WeakMap<TSchema, PropRuntime>();
const RESOURCE_URI_FORMAT = 'resource-uri';

if (!Format.Has(RESOURCE_URI_FORMAT)) {
  Format.Set(RESOURCE_URI_FORMAT, (value) => {
    if (value === '') {
      return true;
    }
    try {
      resolveResourceUri(value, '');
      return true;
    } catch {
      return false;
    }
  });
}

function isEditorFieldMeta(value: unknown): value is EditorFieldMeta {
  return Guard.IsObject(value) && !Guard.IsArray(value);
}

function buildEditorMeta(options?: EditorFieldMeta): EditorFieldMeta | undefined {
  if (!options) {
    return undefined;
  }
  const meta: MutableEditorFieldMeta = {};
  if (options.group !== undefined) {
    meta.group = options.group;
  }
  if (options.order !== undefined) {
    meta.order = options.order;
  }
  if (options.widget !== undefined) {
    meta.widget = options.widget;
  }
  if (options.step !== undefined) {
    meta.step = options.step;
  }
  if (options.unit !== undefined) {
    meta.unit = options.unit;
  }
  if (options.resource !== undefined) {
    meta.resource = options.resource;
  }
  if (options.readOnly !== undefined) {
    meta.readOnly = options.readOnly;
  }
  if (options.hidden !== undefined) {
    meta.hidden = options.hidden;
  }
  return Object.keys(meta).length ? meta : undefined;
}

function buildNumberSchemaOptions(options?: PropNumberOptions): NumberSchemaOptions {
  const schemaOptions: NumberSchemaOptions = {};
  if (options?.min !== undefined) {
    schemaOptions.minimum = options.min;
  }
  if (options?.max !== undefined) {
    schemaOptions.maximum = options.max;
  }
  if (options?.multipleOf !== undefined) {
    schemaOptions.multipleOf = options.multipleOf;
  }
  return schemaOptions;
}

function buildStringSchemaOptions(options?: PropStringOptions): StringSchemaOptions {
  const schemaOptions: StringSchemaOptions = {};
  if (options?.minLength !== undefined) {
    schemaOptions.minLength = options.minLength;
  }
  if (options?.maxLength !== undefined) {
    schemaOptions.maxLength = options.maxLength;
  }
  if (options?.pattern !== undefined) {
    schemaOptions.pattern = options.pattern;
  }
  return schemaOptions;
}

function checkSchemaValue(schema: TSchema, value: unknown, propertyName: string, nodeType: string): JsonValue {
  const label = `${nodeType}.${propertyName}`;
  checkContainers(value, label);
  if (!Check(schema, value)) {
    const [first] = Errors(schema, value);
    const detail = first?.message ? ` (${first.message})` : '';
    throw new TypeError(`${label}: invalid value${detail}.`);
  }
  if (!isJsonValue(value)) {
    throw new TypeError(`${label}: expected a JSON value.`);
  }
  return value;
}

function checkNumberRange(
  value: number,
  schema: TNumber | TInteger,
  options: PropNumberOptions | undefined,
  label: string,
): void {
  if (options?.min !== undefined && options?.max !== undefined && (value < options.min || value > options.max)) {
    throw new RangeError(`${label} must be between ${options.min} and ${options.max}.`);
  }
  if (options?.min !== undefined && value < options.min) {
    throw new RangeError(`${label} must be at least ${options.min}.`);
  }
  if (options?.max !== undefined && value > options.max) {
    throw new RangeError(`${label} must be at most ${options.max}.`);
  }
  if (options?.multipleOf !== undefined && !Check(schema, value)) {
    throw new RangeError(`${label} must be a multiple of ${options.multipleOf}.`);
  }
}

function applyMeta<T extends TSchema>(schema: T, options?: PropMetaOptions<Static<T>>): T;
function applyMeta(schema: TSchema, options?: PropMetaOptions<unknown>): TSchema {
  const patch: SchemaMetaPatch = {};
  if (options?.title !== undefined) {
    patch.title = options.title;
  }
  if (options?.description !== undefined) {
    patch.description = options.description;
  }
  if (options && 'default' in options && options.default !== undefined) {
    patch.default = options.default;
  }
  const nextEditor = buildEditorMeta(options);
  if (nextEditor) {
    const existing = getEditorMeta(schema);
    patch['x-editor'] = existing ? { ...existing, ...nextEditor } : nextEditor;
  }

  const cloned: TSchema = Object.assign(Object.defineProperties({}, Object.getOwnPropertyDescriptors(schema)), patch);
  const prevRuntime = propRuntimes.get(schema);
  const customValidate = options?.validate;
  const customNormalize = options?.normalize;
  if (prevRuntime || customValidate || customNormalize) {
    propRuntimes.set(cloned, {
      fastCheck:
        prevRuntime?.fastCheck || customValidate
          ? (value, propertyName, nodeType) => {
              const checked = prevRuntime?.fastCheck
                ? prevRuntime.fastCheck(value, propertyName, nodeType)
                : checkSchemaValue(schema, value, propertyName, nodeType);
              customValidate?.(checked, propertyName, nodeType);
              return checked;
            }
          : undefined,
      normalize:
        prevRuntime?.normalize || customNormalize
          ? (value) => {
              const base = prevRuntime?.normalize ? prevRuntime.normalize(value) : value;
              if (!customNormalize) {
                return base;
              }
              const normalized = customNormalize(base);
              if (!isJsonValue(normalized)) {
                throw new TypeError('Normalized exported property must be a JSON value.');
              }
              return normalized;
            }
          : undefined,
    });
  }
  return cloned;
}

export function getEditorMeta(schema: TSchema): EditorFieldMeta | undefined {
  if (!Guard.HasPropertyKey(schema, 'x-editor')) {
    return undefined;
  }
  const meta = schema['x-editor'];
  return isEditorFieldMeta(meta) ? meta : undefined;
}

export function validateExportedValue(
  schema: TSchema,
  value: unknown,
  propertyName: string,
  nodeType: string,
): JsonValue {
  const runtime = propRuntimes.get(schema);
  const checked = runtime?.fastCheck
    ? runtime.fastCheck(value, propertyName, nodeType)
    : checkSchemaValue(schema, value, propertyName, nodeType);
  return runtime?.normalize ? runtime.normalize(checked) : checked;
}

export function cloneExportDefault(schema: TSchema, propertyName: string, nodeType: string): JsonValue {
  const raw: unknown = Guard.HasPropertyKey(schema, 'default') ? structuredClone(schema.default) : Create(schema);
  return validateExportedValue(schema, raw, propertyName, nodeType);
}

export const Prop = {
  int(options?: PropNumberOptions): TInteger {
    const schema = Type.Integer(buildNumberSchemaOptions(options));
    propRuntimes.set(schema, {
      fastCheck(value, propertyName, nodeType) {
        const label = `${nodeType}.${propertyName}`;
        if (typeof value !== 'number' || !Number.isSafeInteger(value)) {
          throw new TypeError(`${label} must be an integer.`);
        }
        checkNumberRange(value, schema, options, label);
        return value;
      },
    });
    return applyMeta(schema, options);
  },

  number(options?: PropNumberOptions): TNumber {
    const schema = Type.Number(buildNumberSchemaOptions(options));
    propRuntimes.set(schema, {
      fastCheck(value, propertyName, nodeType) {
        const label = `${nodeType}.${propertyName}`;
        if (typeof value !== 'number' || !Number.isFinite(value)) {
          throw new TypeError(`${label} must be a finite number.`);
        }
        checkNumberRange(value, schema, options, label);
        return value;
      },
    });
    return applyMeta(schema, options);
  },

  bool(options?: PropMetaOptions<boolean>): TBoolean {
    const schema = Type.Boolean();
    propRuntimes.set(schema, {
      fastCheck(value, propertyName, nodeType) {
        if (typeof value !== 'boolean') {
          throw new TypeError(`${nodeType}.${propertyName} must be a boolean.`);
        }
        return value;
      },
    });
    return applyMeta(schema, options);
  },

  string(options?: PropStringOptions): TString {
    const schema = Type.String(buildStringSchemaOptions(options));
    const regex = options?.pattern !== undefined ? new RegExp(options.pattern, 'u') : undefined;
    propRuntimes.set(schema, {
      fastCheck(value, propertyName, nodeType) {
        const label = `${nodeType}.${propertyName}`;
        if (typeof value !== 'string') {
          throw new TypeError(`${label} must be a string.`);
        }
        if (options?.minLength !== undefined && value.length < options.minLength) {
          throw new RangeError(`${label} must be at least ${options.minLength} characters.`);
        }
        if (options?.maxLength !== undefined && value.length > options.maxLength) {
          throw new RangeError(`${label} must be at most ${options.maxLength} characters.`);
        }
        if (regex && !regex.test(value)) {
          throw new TypeError(`${label} does not match pattern ${options?.pattern}.`);
        }
        return value;
      },
    });
    return applyMeta(schema, options);
  },

  resource(options?: PropResourceOptions): TString {
    const schema = Type.String({ format: RESOURCE_URI_FORMAT });
    propRuntimes.set(schema, {
      fastCheck(value, propertyName, nodeType) {
        if (typeof value !== 'string') {
          throw new TypeError(`${nodeType}.${propertyName} must be a string.`);
        }
        if (value !== '') {
          resolveResourceUri(value, '');
        }
        return value;
      },
    });
    const resource: MutableEditorResourceMeta = {};
    if (options?.kind !== undefined) {
      resource.kind = options.kind;
    }
    if (options?.accept !== undefined) {
      resource.accept = options.accept;
    }
    const resourceMeta = Object.keys(resource).length ? resource : undefined;
    return applyMeta(schema, {
      ...options,
      widget: 'resource',
      resource: resourceMeta,
    });
  },

  angle(options?: PropNumberOptions): TNumber {
    return Prop.number({
      widget: 'angle',
      unit: 'rad',
      ...options,
    });
  },

  color(options?: PropStringOptions): TString {
    return Prop.string({
      widget: 'color',
      ...options,
    });
  },

  enum<const Values extends Array<TEnumValue>>(
    values: readonly [...Values],
    options?: PropMetaOptions<Values[number]>,
  ): TEnum<Values> {
    const allowed = new Set<TEnumValue>(values);
    const schema = Type.Enum(values);
    propRuntimes.set(schema, {
      fastCheck(value, propertyName, nodeType) {
        if ((typeof value !== 'string' && typeof value !== 'number') || !allowed.has(value)) {
          throw new TypeError(`${nodeType}.${propertyName} must be one of: ${values.join(', ')}.`);
        }
        return value;
      },
    });
    return applyMeta(schema, options);
  },

  nullable<T extends TSchema>(inner: T, options?: PropMetaOptions<Static<T> | null>): TUnion<[T, TNull]> {
    const innerRuntime = propRuntimes.get(inner);
    const schema = Type.Union([inner, Type.Null()]);
    propRuntimes.set(schema, {
      fastCheck(value, propertyName, nodeType) {
        if (value === null) {
          return null;
        }
        return innerRuntime?.fastCheck
          ? innerRuntime.fastCheck(value, propertyName, nodeType)
          : checkSchemaValue(inner, value, propertyName, nodeType);
      },
      normalize: innerRuntime?.normalize
        ? (value) => (value === null ? null : (innerRuntime.normalize?.(value) ?? value))
        : undefined,
    });
    return applyMeta(schema, options);
  },

  array<T extends TSchema>(item: T, options?: PropMetaOptions<Array<Static<T>>>): TArray<T> {
    const schema = Type.Array(item);
    propRuntimes.set(schema, {
      fastCheck(value, propertyName, nodeType) {
        const label = `${nodeType}.${propertyName}`;
        if (!Array.isArray(value)) {
          throw new TypeError(`${label}: invalid value (Expected array).`);
        }
        const validated = new Array<JsonValue>(value.length);
        for (let i = 0; i < value.length; i++) {
          validated[i] = validateExportedValue(item, value[i], `${propertyName}[${i}]`, nodeType);
        }
        return validated;
      },
    });
    return applyMeta(schema, options);
  },

  object<T extends TProperties>(properties: T, options?: PropMetaOptions<Static<TObject<T>>>): TObject<T> {
    const schema = Type.Object(properties, { additionalProperties: false });
    const propEntries = Object.entries(properties);
    const allRequired = propEntries.every(([, propSchema]) => !Guard.HasPropertyKey(propSchema, '~optional'));
    if (allRequired) {
      propRuntimes.set(schema, {
        fastCheck(value, propertyName, nodeType) {
          const label = `${nodeType}.${propertyName}`;
          if (!Guard.IsObject(value) || Guard.IsArray(value) || Guard.IsClassInstance(value)) {
            throw new TypeError(`${label}: invalid value (Expected object).`);
          }
          const keys = Object.keys(value);
          if (keys.length !== propEntries.length) {
            return checkSchemaValue(schema, value, propertyName, nodeType);
          }
          const validated: Array<[string, JsonValue]> = [];
          for (const [key, propSchema] of propEntries) {
            if (!globalThis.Object.hasOwn(value, key)) {
              return checkSchemaValue(schema, value, propertyName, nodeType);
            }
            validated.push([key, validateExportedValue(propSchema, value[key], `${propertyName}.${key}`, nodeType)]);
          }
          return Object.fromEntries(validated);
        },
      });
    }
    return applyMeta(schema, options);
  },

  meta<T extends TSchema>(schema: T, options?: PropMetaOptions<Static<T>>): T {
    return applyMeta(schema, options);
  },
};
