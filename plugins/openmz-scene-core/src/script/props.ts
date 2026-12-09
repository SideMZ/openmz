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
import { checkContainers, cloneJsonFast, copyJson, isJsonValue } from '../schema/schema.ts';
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
  readonly serializeCheck?: (value: unknown, propertyName: string, nodeType: string, errorPath: string) => JsonValue;
  readonly normalize?: (value: JsonValue) => JsonValue;
  readonly primitive?: boolean;
  readonly returnsFreshObject?: boolean;
  readonly immutable?: boolean;
}

export interface ResolvedPropValidator {
  readonly validate: (value: unknown, propertyName: string, nodeType: string) => JsonValue;
  readonly serializeValue: (value: unknown, propertyName: string, nodeType: string, errorPath: string) => JsonValue;
  readonly primitive: boolean;
  readonly returnsFreshObject: boolean;
  readonly immutable: boolean;
}

const PROP_RUNTIME = Symbol('propRuntime');
const propRuntimes = new WeakMap<TSchema, PropRuntime>();
const runtimeTokens = new WeakMap<object, PropRuntime>();
const resolvedValidators = new WeakMap<TSchema, ResolvedPropValidator>();
const RESOURCE_URI_FORMAT = 'resource-uri';

function getPropRuntime(schema: TSchema): PropRuntime | undefined {
  const direct = propRuntimes.get(schema);
  if (direct) {
    return direct;
  }
  const descriptor = Object.getOwnPropertyDescriptor(schema, PROP_RUNTIME);
  const token: unknown = descriptor?.value;
  return Guard.IsObject(token) ? runtimeTokens.get(token) : undefined;
}

function setPropRuntime(schema: TSchema, runtime: PropRuntime): void {
  propRuntimes.set(schema, runtime);
  const token = {};
  runtimeTokens.set(token, runtime);
  Object.defineProperty(schema, PROP_RUNTIME, {
    value: token,
    enumerable: false,
    configurable: true,
    writable: true,
  });
}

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

function checkTypeBoxOnly(schema: TSchema, value: JsonValue, propertyName: string, nodeType: string): JsonValue {
  if (!Check(schema, value)) {
    const [first] = Errors(schema, value);
    const detail = first?.message ? ` (${first.message})` : '';
    throw new TypeError(`${nodeType}.${propertyName}: invalid value${detail}.`);
  }
  return value;
}

function checkAndCopySchemaValue(
  schema: TSchema,
  value: unknown,
  propertyName: string,
  nodeType: string,
  errorPath: string,
): JsonValue {
  return checkTypeBoxOnly(schema, copyJson(value, errorPath), propertyName, nodeType);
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
    const prevSerializeCheck = baseRuntime?.serializeCheck;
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
    const serializeCheck = customValidate
      ? (value: unknown, propertyName: string, nodeType: string, errorPath: string): JsonValue => {
          const checked = prevSerializeCheck
            ? prevSerializeCheck(value, propertyName, nodeType, errorPath)
            : prevFastCheck
              ? prevFastCheck(baseRuntime?.primitive ? value : copyJson(value, errorPath), propertyName, nodeType)
              : checkAndCopySchemaValue(schema, value, propertyName, nodeType, errorPath);
          customValidate(checked, propertyName, nodeType);
          return checked;
        }
      : prevSerializeCheck;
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
    setPropRuntime(target, {
      fastCheck,
      serializeCheck,
      normalize,
      primitive: baseRuntime?.primitive,
      returnsFreshObject: customNormalize ? false : baseRuntime?.returnsFreshObject,
      immutable: customNormalize ? false : baseRuntime?.immutable,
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
  const existing = getPropRuntime(schema);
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
  const runtime = getPropRuntime(schema);
  const fastCheck = runtime?.fastCheck;
  const serializeCheck = runtime?.serializeCheck;
  const normalize = runtime?.normalize;
  const primitive = Boolean(runtime?.primitive);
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
  const serializeValue = serializeCheck
    ? serializeCheck
    : fastCheck
      ? primitive
        ? (value: unknown, propertyName: string, nodeType: string, _errorPath: string): JsonValue =>
            fastCheck(value, propertyName, nodeType)
        : (value: unknown, propertyName: string, nodeType: string, errorPath: string): JsonValue =>
            fastCheck(copyJson(value, errorPath), propertyName, nodeType)
      : (value: unknown, propertyName: string, nodeType: string, errorPath: string): JsonValue =>
          checkAndCopySchemaValue(schema, value, propertyName, nodeType, errorPath);
  const resolved: ResolvedPropValidator = {
    validate,
    serializeValue,
    primitive,
    returnsFreshObject: Boolean(runtime?.returnsFreshObject),
    immutable: Boolean(runtime?.immutable),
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
  return resolvePropValidator(schema).validate(value, propertyName, nodeType);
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
    const allowed = new Map<unknown, JsonValue>();
    for (const item of values) {
      if (item !== undefined) {
        allowed.set(item, item);
      }
    }
    const schema = Type.Enum(values);
    return finishProp(
      schema,
      {
        primitive: true,
        fastCheck(value, propertyName, nodeType) {
          const matched = allowed.get(value);
          if (matched === undefined) {
            throw new TypeError(`${nodeType}.${propertyName} must be one of: ${values.join(', ')}.`);
          }
          return matched;
        },
      },
      options,
      false,
    );
  },

  nullable<T extends TSchema>(inner: T, options?: PropMetaOptions<Static<T> | null>): TUnion<[T, TNull]> {
    const innerRuntime = getPropRuntime(inner);
    const innerValidator = resolvePropValidator(inner);
    const innerNormalize = innerRuntime?.normalize;
    const schema = Type.Union([inner, Type.Null()]);
    return finishProp(
      schema,
      {
        primitive: innerValidator.primitive,
        returnsFreshObject: innerValidator.returnsFreshObject,
        immutable: innerValidator.immutable,
        fastCheck(value, propertyName, nodeType) {
          if (value === null) {
            return null;
          }
          return innerRuntime?.fastCheck
            ? innerRuntime.fastCheck(value, propertyName, nodeType)
            : checkSchemaValue(inner, value, propertyName, nodeType);
        },
        serializeCheck(value, propertyName, nodeType, errorPath) {
          if (value === null) {
            return null;
          }
          return innerValidator.serializeValue(value, propertyName, nodeType, errorPath);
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
    const checkArray = (
      value: unknown,
      propertyName: string,
      nodeType: string,
      errorPath: string,
      forSerialize: boolean,
    ): JsonValue => {
      if (!Array.isArray(value)) {
        throw new TypeError(`${nodeType}.${propertyName}: invalid value (Expected array).`);
      }
      const length = value.length;
      const validated = new Array<JsonValue>(length);
      for (let i = 0; i < length; i++) {
        validated[i] = forSerialize
          ? itemValidator.serializeValue(value[i], `${propertyName}[${i}]`, nodeType, `${errorPath}.${i}`)
          : itemValidator.validate(value[i], `${propertyName}[${i}]`, nodeType);
      }
      return validated;
    };
    return finishProp(
      schema,
      {
        returnsFreshObject: itemValidator.primitive || itemValidator.returnsFreshObject,
        fastCheck(value, propertyName, nodeType) {
          return checkArray(value, propertyName, nodeType, propertyName, false);
        },
        serializeCheck(value, propertyName, nodeType, errorPath) {
          return checkArray(value, propertyName, nodeType, errorPath, true);
        },
      },
      options,
      false,
    );
  },

  object<T extends TProperties>(properties: T, options?: PropMetaOptions<Static<TObject<T>>>): TObject<T> {
    const schema = Type.Object(properties, { additionalProperties: false });
    const propEntries = Object.entries(properties);
    const compiledEntries = propEntries.map(
      ([key, propSchema]) =>
        [key, resolvePropValidator(propSchema), Guard.HasPropertyKey(propSchema, '~optional')] as const,
    );
    const hasProtoKey = propEntries.some(([key]) => key === '__proto__');
    const returnsFreshObject = compiledEntries.every(([, v]) => v.primitive || v.returnsFreshObject);
    const checkObject = (
      value: unknown,
      propertyName: string,
      nodeType: string,
      errorPath: string,
      forSerialize: boolean,
    ): JsonValue => {
      if (!Guard.IsObject(value) || Guard.IsArray(value) || Guard.IsClassInstance(value)) {
        throw new TypeError(`${nodeType}.${propertyName}: invalid value (Expected object).`);
      }
      let ownKeyCount = 0;
      for (const key in value) {
        if (globalThis.Object.hasOwn(value, key)) {
          ownKeyCount++;
        }
      }
      if (ownKeyCount > compiledEntries.length) {
        return checkSchemaValue(schema, value, propertyName, nodeType);
      }
      const validated: JsonObject = {};
      let matchedCount = 0;
      for (let i = 0; i < compiledEntries.length; i++) {
        const [key, propValidator, optional] = compiledEntries[i];
        if (!globalThis.Object.hasOwn(value, key)) {
          if (!optional) {
            return checkSchemaValue(schema, value, propertyName, nodeType);
          }
          continue;
        }
        matchedCount++;
        const next = forSerialize
          ? propValidator.serializeValue(value[key], `${propertyName}.${key}`, nodeType, `${errorPath}.${key}`)
          : propValidator.validate(value[key], `${propertyName}.${key}`, nodeType);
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
      if (matchedCount !== ownKeyCount) {
        return checkSchemaValue(schema, value, propertyName, nodeType);
      }
      return validated;
    };
    return finishProp(
      schema,
      {
        returnsFreshObject,
        fastCheck(value, propertyName, nodeType) {
          return checkObject(value, propertyName, nodeType, propertyName, false);
        },
        serializeCheck(value, propertyName, nodeType, errorPath) {
          return checkObject(value, propertyName, nodeType, errorPath, true);
        },
      },
      options,
      false,
    );
  },

  meta<T extends TSchema>(schema: T, options?: PropMetaOptions<Static<T>>): T {
    return finishProp(schema, getPropRuntime(schema), options, true);
  },
};
