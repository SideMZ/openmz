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
import { validateResourceUri } from '../resource/uri.ts';
import { checkContainers, cloneJsonFast, isJsonValue } from '../schema/schema.ts';
import type { JsonObject, JsonValue } from '../schema/schema.ts';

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

export interface PropRuntime {
  readonly fastCheck?: (value: unknown, propertyName: string, nodeType: string) => JsonValue;
  readonly normalize?: (value: JsonValue) => JsonValue;
  readonly primitive?: boolean;
  readonly returnsFreshObject?: boolean;
}

export interface ResolvedPropValidator {
  readonly validate: (value: unknown, propertyName: string, nodeType: string) => JsonValue;
  readonly primitive: boolean;
  readonly returnsFreshObject: boolean;
}

const propRuntimes = new WeakMap<TSchema, PropRuntime>();
const resolvedValidators = new WeakMap<TSchema, ResolvedPropValidator>();
const RESOURCE_URI_FORMAT = 'resource-uri';

if (!Format.Has(RESOURCE_URI_FORMAT)) {
  Format.Set(RESOURCE_URI_FORMAT, (value) => {
    if (value === '') {
      return true;
    }
    try {
      validateResourceUri(value);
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
  const validJson = checkContainers(value, label);
  if (!Check(schema, value)) {
    const [first] = Errors(schema, value);
    const detail = first?.message ? ` (${first.message})` : '';
    throw new TypeError(`${label}: invalid value${detail}.`);
  }
  if (!validJson) {
    throw new TypeError(`${label}: expected a JSON value.`);
  }
  return value;
}

function checkNumberRange(
  value: number,
  schema: TNumber | TInteger,
  min: number | undefined,
  max: number | undefined,
  multipleOf: number | undefined,
  propertyName: string,
  nodeType: string,
): void {
  if (min !== undefined && max !== undefined && (value < min || value > max)) {
    throw new RangeError(`${nodeType}.${propertyName} must be between ${min} and ${max}.`);
  }
  if (min !== undefined && value < min) {
    throw new RangeError(`${nodeType}.${propertyName} must be at least ${min}.`);
  }
  if (max !== undefined && value > max) {
    throw new RangeError(`${nodeType}.${propertyName} must be at most ${max}.`);
  }
  if (multipleOf !== undefined && !Check(schema, value)) {
    throw new RangeError(`${nodeType}.${propertyName} must be a multiple of ${multipleOf}.`);
  }
}

function finishProp<T extends TSchema>(
  schema: T,
  baseRuntime: PropRuntime | undefined,
  options: PropMetaOptions<Static<T>> | undefined,
  cloneSchema: boolean,
): T;
function finishProp(
  schema: TSchema,
  baseRuntime: PropRuntime | undefined,
  options: PropMetaOptions<unknown> | undefined,
  cloneSchema: boolean,
): TSchema {
  const patch: SchemaMetaPatch = {};
  let hasPatch = false;
  if (options?.title !== undefined) {
    patch.title = options.title;
    hasPatch = true;
  }
  if (options?.description !== undefined) {
    patch.description = options.description;
    hasPatch = true;
  }
  if (options?.default !== undefined) {
    patch.default = options.default;
    hasPatch = true;
  }
  const nextEditor = buildEditorMeta(options);
  if (nextEditor) {
    const existing = getEditorMeta(schema);
    patch['x-editor'] = existing ? { ...existing, ...nextEditor } : nextEditor;
    hasPatch = true;
  }

  const target: TSchema = cloneSchema
    ? Object.assign(Object.defineProperties({}, Object.getOwnPropertyDescriptors(schema)), patch)
    : hasPatch
      ? Object.assign(schema, patch)
      : schema;

  const customValidate = options?.validate;
  const customNormalize = options?.normalize;
  if (baseRuntime || customValidate || customNormalize) {
    const prevFastCheck = baseRuntime?.fastCheck;
    const prevNormalize = baseRuntime?.normalize;
    const fastCheck = customValidate
      ? (value: unknown, propertyName: string, nodeType: string): JsonValue => {
          const checked = prevFastCheck
            ? prevFastCheck(value, propertyName, nodeType)
            : checkSchemaValue(schema, value, propertyName, nodeType);
          customValidate(checked, propertyName, nodeType);
          return checked;
        }
      : prevFastCheck;
    const normalize = customNormalize
      ? (value: JsonValue): JsonValue => {
          const base = prevNormalize ? prevNormalize(value) : value;
          const normalized = customNormalize(base);
          if (!isJsonValue(normalized)) {
            throw new TypeError('Normalized exported property must be a JSON value.');
          }
          return normalized;
        }
      : prevNormalize;
    propRuntimes.set(target, {
      fastCheck,
      normalize,
      primitive: customNormalize ? false : baseRuntime?.primitive,
      returnsFreshObject: customNormalize ? false : baseRuntime?.returnsFreshObject,
    });
    resolvedValidators.delete(target);
  }
  return target;
}

/** @internal Attach a trusted runtime to a newly constructed schema without cloning twice. */
export function defineInternalProp<T extends TSchema>(
  schema: T,
  runtime?: PropRuntime,
  options?: PropMetaOptions<Static<T>>,
): T {
  const existing = propRuntimes.get(schema);
  const merged = existing && runtime ? { ...existing, ...runtime } : (runtime ?? existing);
  return finishProp(schema, merged, options, false);
}

export function getEditorMeta(schema: TSchema): EditorFieldMeta | undefined {
  if (!Guard.HasPropertyKey(schema, 'x-editor')) {
    return undefined;
  }
  const meta = schema['x-editor'];
  return isEditorFieldMeta(meta) ? meta : undefined;
}

export function resolvePropValidator(schema: TSchema): ResolvedPropValidator {
  const cached = resolvedValidators.get(schema);
  if (cached) {
    return cached;
  }
  const runtime = propRuntimes.get(schema);
  const fastCheck = runtime?.fastCheck;
  const normalize = runtime?.normalize;
  const validate = fastCheck
    ? normalize
      ? (value: unknown, propertyName: string, nodeType: string): JsonValue =>
          normalize(fastCheck(value, propertyName, nodeType))
      : fastCheck
    : normalize
      ? (value: unknown, propertyName: string, nodeType: string): JsonValue =>
          normalize(checkSchemaValue(schema, value, propertyName, nodeType))
      : (value: unknown, propertyName: string, nodeType: string): JsonValue =>
          checkSchemaValue(schema, value, propertyName, nodeType);
  const resolved: ResolvedPropValidator = {
    validate,
    primitive: Boolean(runtime?.primitive),
    returnsFreshObject: Boolean(runtime?.returnsFreshObject),
  };
  resolvedValidators.set(schema, resolved);
  return resolved;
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
  const raw: unknown = Guard.HasPropertyKey(schema, 'default')
    ? isJsonValue(schema.default)
      ? cloneJsonFast(schema.default)
      : schema.default
    : Create(schema);
  return validateExportedValue(schema, raw, propertyName, nodeType);
}

export const Prop = {
  int(options?: PropNumberOptions): TInteger {
    const schema = Type.Integer(buildNumberSchemaOptions(options));
    const min = options?.min;
    const max = options?.max;
    const multipleOf = options?.multipleOf;
    const hasRange = min !== undefined || max !== undefined || multipleOf !== undefined;
    return finishProp(
      schema,
      {
        primitive: true,
        fastCheck: hasRange
          ? (value, propertyName, nodeType) => {
              if (typeof value !== 'number' || !Number.isSafeInteger(value)) {
                throw new TypeError(`${nodeType}.${propertyName} must be an integer.`);
              }
              checkNumberRange(value, schema, min, max, multipleOf, propertyName, nodeType);
              return value;
            }
          : (value, propertyName, nodeType) => {
              if (typeof value !== 'number' || !Number.isSafeInteger(value)) {
                throw new TypeError(`${nodeType}.${propertyName} must be an integer.`);
              }
              return value;
            },
      },
      options,
      false,
    );
  },

  number(options?: PropNumberOptions): TNumber {
    const schema = Type.Number(buildNumberSchemaOptions(options));
    const min = options?.min;
    const max = options?.max;
    const multipleOf = options?.multipleOf;
    const hasRange = min !== undefined || max !== undefined || multipleOf !== undefined;
    return finishProp(
      schema,
      {
        primitive: true,
        fastCheck: hasRange
          ? (value, propertyName, nodeType) => {
              if (typeof value !== 'number' || !Number.isFinite(value)) {
                throw new TypeError(`${nodeType}.${propertyName} must be a finite number.`);
              }
              checkNumberRange(value, schema, min, max, multipleOf, propertyName, nodeType);
              return value;
            }
          : (value, propertyName, nodeType) => {
              if (typeof value !== 'number' || !Number.isFinite(value)) {
                throw new TypeError(`${nodeType}.${propertyName} must be a finite number.`);
              }
              return value;
            },
      },
      options,
      false,
    );
  },

  bool(options?: PropMetaOptions<boolean>): TBoolean {
    const schema = Type.Boolean();
    return finishProp(
      schema,
      {
        primitive: true,
        fastCheck(value, propertyName, nodeType) {
          if (typeof value !== 'boolean') {
            throw new TypeError(`${nodeType}.${propertyName} must be a boolean.`);
          }
          return value;
        },
      },
      options,
      false,
    );
  },

  string(options?: PropStringOptions): TString {
    const schema = Type.String(buildStringSchemaOptions(options));
    const minLength = options?.minLength;
    const maxLength = options?.maxLength;
    const pattern = options?.pattern;
    const regex = pattern !== undefined ? new RegExp(pattern, 'u') : undefined;
    const hasConstraints = minLength !== undefined || maxLength !== undefined || regex !== undefined;
    return finishProp(
      schema,
      {
        primitive: true,
        fastCheck: hasConstraints
          ? (value, propertyName, nodeType) => {
              if (typeof value !== 'string') {
                throw new TypeError(`${nodeType}.${propertyName} must be a string.`);
              }
              if (minLength !== undefined && value.length < minLength) {
                throw new RangeError(`${nodeType}.${propertyName} must be at least ${minLength} characters.`);
              }
              if (maxLength !== undefined && value.length > maxLength) {
                throw new RangeError(`${nodeType}.${propertyName} must be at most ${maxLength} characters.`);
              }
              if (regex && !regex.test(value)) {
                throw new TypeError(`${nodeType}.${propertyName} does not match pattern ${pattern}.`);
              }
              return value;
            }
          : (value, propertyName, nodeType) => {
              if (typeof value !== 'string') {
                throw new TypeError(`${nodeType}.${propertyName} must be a string.`);
              }
              return value;
            },
      },
      options,
      false,
    );
  },

  resource(options?: PropResourceOptions): TString {
    const schema = Type.String({ format: RESOURCE_URI_FORMAT });
    const resource: MutableEditorResourceMeta = {};
    if (options?.kind !== undefined) {
      resource.kind = options.kind;
    }
    if (options?.accept !== undefined) {
      resource.accept = options.accept;
    }
    const resourceMeta = Object.keys(resource).length ? resource : undefined;
    return finishProp(
      schema,
      {
        primitive: true,
        fastCheck(value, propertyName, nodeType) {
          if (typeof value !== 'string') {
            throw new TypeError(`${nodeType}.${propertyName} must be a string.`);
          }
          if (value !== '') {
            validateResourceUri(value);
          }
          return value;
        },
      },
      {
        ...options,
        widget: 'resource',
        resource: resourceMeta,
      },
      false,
    );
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
    return finishProp(
      schema,
      {
        primitive: true,
        fastCheck(value, propertyName, nodeType) {
          if ((typeof value !== 'string' && typeof value !== 'number') || !allowed.has(value)) {
            throw new TypeError(`${nodeType}.${propertyName} must be one of: ${values.join(', ')}.`);
          }
          return value;
        },
      },
      options,
      false,
    );
  },

  nullable<T extends TSchema>(inner: T, options?: PropMetaOptions<Static<T> | null>): TUnion<[T, TNull]> {
    const innerRuntime = propRuntimes.get(inner);
    const innerNormalize = innerRuntime?.normalize;
    const schema = Type.Union([inner, Type.Null()]);
    return finishProp(
      schema,
      {
        primitive: innerRuntime?.primitive,
        returnsFreshObject: innerRuntime?.returnsFreshObject,
        fastCheck(value, propertyName, nodeType) {
          if (value === null) {
            return null;
          }
          return innerRuntime?.fastCheck
            ? innerRuntime.fastCheck(value, propertyName, nodeType)
            : checkSchemaValue(inner, value, propertyName, nodeType);
        },
        normalize: innerNormalize ? (value) => (value === null ? null : innerNormalize(value)) : undefined,
      },
      options,
      false,
    );
  },

  array<T extends TSchema>(item: T, options?: PropMetaOptions<Array<Static<T>>>): TArray<T> {
    const schema = Type.Array(item);
    const itemValidator = resolvePropValidator(item);
    return finishProp(
      schema,
      {
        returnsFreshObject: itemValidator.primitive || itemValidator.returnsFreshObject,
        fastCheck(value, propertyName, nodeType) {
          if (!Array.isArray(value)) {
            throw new TypeError(`${nodeType}.${propertyName}: invalid value (Expected array).`);
          }
          const length = value.length;
          const validated = new Array<JsonValue>(length);
          for (let i = 0; i < length; i++) {
            validated[i] = itemValidator.validate(value[i], `${propertyName}[${i}]`, nodeType);
          }
          return validated;
        },
      },
      options,
      false,
    );
  },

  object<T extends TProperties>(properties: T, options?: PropMetaOptions<Static<TObject<T>>>): TObject<T> {
    const schema = Type.Object(properties, { additionalProperties: false });
    const propEntries = Object.entries(properties);
    const allRequired = propEntries.every(([, propSchema]) => !Guard.HasPropertyKey(propSchema, '~optional'));
    let baseRuntime: PropRuntime | undefined;
    if (allRequired) {
      const compiledEntries = propEntries.map(([key, propSchema]) => [key, resolvePropValidator(propSchema)] as const);
      const hasProtoKey = propEntries.some(([key]) => key === '__proto__');
      const returnsFreshObject = compiledEntries.every(([, v]) => v.primitive || v.returnsFreshObject);
      baseRuntime = {
        returnsFreshObject,
        fastCheck(value, propertyName, nodeType) {
          if (!Guard.IsObject(value) || Guard.IsArray(value) || Guard.IsClassInstance(value)) {
            throw new TypeError(`${nodeType}.${propertyName}: invalid value (Expected object).`);
          }
          let ownKeyCount = 0;
          for (const key in value) {
            if (globalThis.Object.hasOwn(value, key)) {
              ownKeyCount++;
            }
          }
          if (ownKeyCount !== compiledEntries.length) {
            return checkSchemaValue(schema, value, propertyName, nodeType);
          }
          const validated: JsonObject = {};
          for (let i = 0; i < compiledEntries.length; i++) {
            const [key, propValidator] = compiledEntries[i];
            if (!globalThis.Object.hasOwn(value, key)) {
              return checkSchemaValue(schema, value, propertyName, nodeType);
            }
            const next = propValidator.validate(value[key], `${propertyName}.${key}`, nodeType);
            if (hasProtoKey && key === '__proto__') {
              Object.defineProperty(validated, key, {
                value: next,
                enumerable: true,
                writable: true,
                configurable: true,
              });
            } else {
              validated[key] = next;
            }
          }
          return validated;
        },
      };
    }
    return finishProp(schema, baseRuntime, options, false);
  },

  meta<T extends TSchema>(schema: T, options?: PropMetaOptions<Static<T>>): T {
    return finishProp(schema, propRuntimes.get(schema), options, true);
  },
};
