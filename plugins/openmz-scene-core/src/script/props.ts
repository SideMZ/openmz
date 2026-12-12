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
import { checkContainers, cloneJsonFast, copyJson, isJsonValue, setJsonProperty } from '../schema/schema.ts';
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
  readonly fastCheck?: (value: unknown, propertyName: string, nodeType: string, normalized?: boolean) => JsonValue;
  readonly customNormalized?: boolean;
  readonly serializeCheck?: (value: unknown, propertyName: string, nodeType: string, errorPath: string) => JsonValue;
  readonly normalize?: (value: JsonValue, normalized?: boolean) => JsonValue;
  readonly primitive?: boolean;
  readonly returnsFreshObject?: boolean;
  readonly immutable?: boolean;
}

export interface ResolvedPropValidator {
  readonly validate: (value: unknown, propertyName: string, nodeType: string, normalized?: boolean) => JsonValue;
  readonly customNormalized: boolean;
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
  let meta: MutableEditorFieldMeta | undefined;
  if (options.group !== undefined) {
    (meta ??= {}).group = options.group;
  }
  if (options.order !== undefined) {
    (meta ??= {}).order = options.order;
  }
  if (options.widget !== undefined) {
    (meta ??= {}).widget = options.widget;
  }
  if (options.step !== undefined) {
    (meta ??= {}).step = options.step;
  }
  if (options.unit !== undefined) {
    (meta ??= {}).unit = options.unit;
  }
  if (options.resource !== undefined) {
    (meta ??= {}).resource = options.resource;
  }
  if (options.readOnly !== undefined) {
    (meta ??= {}).readOnly = options.readOnly;
  }
  if (options.hidden !== undefined) {
    (meta ??= {}).hidden = options.hidden;
  }
  return meta;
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

function checkInt(value: unknown, propertyName: string, nodeType: string): number {
  if (typeof value !== 'number' || !Number.isSafeInteger(value)) {
    throw new TypeError(`${nodeType}.${propertyName} must be an integer.`);
  }
  return value;
}

function checkNumber(value: unknown, propertyName: string, nodeType: string): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    throw new TypeError(`${nodeType}.${propertyName} must be a finite number.`);
  }
  return value;
}

function checkBool(value: unknown, propertyName: string, nodeType: string): boolean {
  if (typeof value !== 'boolean') {
    throw new TypeError(`${nodeType}.${propertyName} must be a boolean.`);
  }
  return value;
}

function checkString(value: unknown, propertyName: string, nodeType: string): string {
  if (typeof value !== 'string') {
    throw new TypeError(`${nodeType}.${propertyName} must be a string.`);
  }
  return value;
}

function checkResource(value: unknown, propertyName: string, nodeType: string): string {
  if (typeof value !== 'string') {
    throw new TypeError(`${nodeType}.${propertyName} must be a string.`);
  }
  if (value !== '') {
    validateResourceUri(value);
  }
  return value;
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

function isMultipleOf(value: number, multipleOf: number): boolean {
  if (multipleOf === 0) {
    return value === 0;
  }
  if (Number.isInteger(multipleOf)) {
    return value % multipleOf === 0;
  }
  if (value % multipleOf === 0) {
    return true;
  }
  if (!Number.isFinite(multipleOf)) {
    return false;
  }
  // Allow roundoff in small decimal sums without accepting a fraction of a step at large magnitudes.
  const quotient = value / multipleOf;
  const roundoff = Math.abs(quotient) * Number.EPSILON;
  if (roundoff <= 1e-12 && Math.round(quotient) !== 0 && Math.abs(quotient - Math.round(quotient)) <= roundoff) {
    return true;
  }
  // Compare the decimal values described by the schema, including scientific notation.
  return isDecimalMultiple(value, multipleOf);
}

function decimalParts(value: number): [bigint, number] {
  const [mantissa, exponent] = Math.abs(value).toString().split('e');
  const [whole, fraction = ''] = mantissa.split('.');
  return [BigInt(whole + fraction), Number(exponent ?? 0) - fraction.length];
}

function isDecimalMultiple(value: number, step: number): boolean {
  const [a, aExponent] = decimalParts(value);
  const [b, bExponent] = decimalParts(step);
  const scale = aExponent - bExponent;
  return scale >= 0 ? (a * 10n ** BigInt(scale)) % b === 0n : a % (b * 10n ** BigInt(-scale)) === 0n;
}

function checkNumberRange(
  value: number,
  min: number | undefined,
  max: number | undefined,
  multipleOf: number | undefined,
  propertyName: string,
  nodeType: string,
): void {
  if (min !== undefined && max !== undefined) {
    if (value < min || value > max) {
      throw new RangeError(`${nodeType}.${propertyName} must be between ${min} and ${max}.`);
    }
  } else if (min !== undefined && value < min) {
    throw new RangeError(`${nodeType}.${propertyName} must be at least ${min}.`);
  } else if (max !== undefined && value > max) {
    throw new RangeError(`${nodeType}.${propertyName} must be at most ${max}.`);
  }
  if (multipleOf !== undefined && !isMultipleOf(value, multipleOf)) {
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
    let fastCheck = prevFastCheck;
    let serializeCheck = prevSerializeCheck;
    if (customValidate) {
      const baseFastCheck =
        prevFastCheck ??
        ((value: unknown, propertyName: string, nodeType: string): JsonValue =>
          checkSchemaValue(schema, value, propertyName, nodeType));
      fastCheck = (value: unknown, propertyName: string, nodeType: string, normalized?: boolean): JsonValue => {
        const checked = baseFastCheck(value, propertyName, nodeType, normalized);
        customValidate(checked, propertyName, nodeType);
        return checked;
      };
      const baseSerializeCheck =
        prevSerializeCheck ??
        (prevFastCheck
          ? baseRuntime?.primitive
            ? (value: unknown, propertyName: string, nodeType: string) => prevFastCheck(value, propertyName, nodeType)
            : (value: unknown, propertyName: string, nodeType: string, errorPath: string): JsonValue =>
                prevFastCheck(copyJson(value, errorPath), propertyName, nodeType)
          : (value: unknown, propertyName: string, nodeType: string, errorPath: string): JsonValue =>
              checkAndCopySchemaValue(schema, value, propertyName, nodeType, errorPath));
      serializeCheck = (value: unknown, propertyName: string, nodeType: string, errorPath: string): JsonValue => {
        const checked = baseSerializeCheck(value, propertyName, nodeType, errorPath);
        customValidate(checked, propertyName, nodeType);
        return checked;
      };
    }
    const normalize = customNormalize
      ? (value: JsonValue, alreadyNormalized?: boolean): JsonValue => {
          const input = prevNormalize ? prevNormalize(value, alreadyNormalized) : value;
          if (alreadyNormalized) {
            return input;
          }
          const normalized = customNormalize(input);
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
      customNormalized: Boolean(customNormalize || baseRuntime?.customNormalized),
      returnsFreshObject: customNormalize ? false : baseRuntime?.returnsFreshObject,
      immutable: customNormalize ? false : baseRuntime?.immutable,
    });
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
  resolvedValidators.delete(schema);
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
      ? (value: unknown, propertyName: string, nodeType: string, normalized?: boolean): JsonValue =>
          normalize(fastCheck(value, propertyName, nodeType, normalized), normalized)
      : fastCheck
    : normalize
      ? (value: unknown, propertyName: string, nodeType: string, normalized?: boolean): JsonValue =>
          normalize(checkSchemaValue(schema, value, propertyName, nodeType), normalized)
      : (value: unknown, propertyName: string, nodeType: string): JsonValue =>
          checkSchemaValue(schema, value, propertyName, nodeType);
  const serializeValue =
    serializeCheck ??
    (fastCheck
      ? primitive
        ? (value: unknown, propertyName: string, nodeType: string) => fastCheck(value, propertyName, nodeType)
        : (value: unknown, propertyName: string, nodeType: string, errorPath: string): JsonValue =>
            fastCheck(copyJson(value, errorPath), propertyName, nodeType)
      : (value: unknown, propertyName: string, nodeType: string, errorPath: string): JsonValue =>
          checkAndCopySchemaValue(schema, value, propertyName, nodeType, errorPath));
  const resolved: ResolvedPropValidator = {
    validate,
    serializeValue,
    customNormalized: Boolean(runtime?.customNormalized),
    primitive,
    returnsFreshObject: Boolean(runtime?.returnsFreshObject),
    immutable: Boolean(runtime?.immutable),
  };
  resolvedValidators.set(schema, resolved);
  return resolved;
}

export function cloneExportDefault(
  schema: TSchema,
  propertyName: string,
  nodeType: string,
  validator = resolvePropValidator(schema),
): JsonValue {
  const raw: unknown = Guard.HasPropertyKey(schema, 'default')
    ? isJsonValue(schema.default)
      ? cloneJsonFast(schema.default)
      : schema.default
    : Create(schema);
  return validator.validate(raw, propertyName, nodeType);
}

interface CompiledObjectEntry {
  readonly validator: ResolvedPropValidator;
  readonly optional: boolean;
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
              const checked = checkInt(value, propertyName, nodeType);
              checkNumberRange(checked, min, max, multipleOf, propertyName, nodeType);
              return checked;
            }
          : checkInt,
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
              const checked = checkNumber(value, propertyName, nodeType);
              checkNumberRange(checked, min, max, multipleOf, propertyName, nodeType);
              return checked;
            }
          : checkNumber,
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
        fastCheck: checkBool,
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
              const checked = checkString(value, propertyName, nodeType);
              if (minLength !== undefined && checked.length < minLength) {
                throw new RangeError(`${nodeType}.${propertyName} must be at least ${minLength} characters.`);
              }
              if (maxLength !== undefined && checked.length > maxLength) {
                throw new RangeError(`${nodeType}.${propertyName} must be at most ${maxLength} characters.`);
              }
              if (regex && !regex.test(checked)) {
                throw new TypeError(`${nodeType}.${propertyName} does not match pattern ${pattern}.`);
              }
              return checked;
            }
          : checkString,
      },
      options,
      false,
    );
  },

  resource(options?: PropResourceOptions): TString {
    const schema = Type.String({ format: RESOURCE_URI_FORMAT });
    let resourceMeta: MutableEditorResourceMeta | undefined;
    if (options?.kind !== undefined) {
      (resourceMeta ??= {}).kind = options.kind;
    }
    if (options?.accept !== undefined) {
      (resourceMeta ??= {}).accept = options.accept;
    }
    return finishProp(
      schema,
      {
        primitive: true,
        fastCheck: checkResource,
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
    const innerValidator = resolvePropValidator(inner);
    const innerValidate = innerValidator.validate;
    const innerSerialize = innerValidator.serializeValue;
    const schema = Type.Union([inner, Type.Null()]);
    return finishProp(
      schema,
      {
        primitive: innerValidator.primitive,
        customNormalized: innerValidator.customNormalized,
        returnsFreshObject: innerValidator.returnsFreshObject,
        immutable: innerValidator.immutable,
        fastCheck: (value, propertyName, nodeType, normalized) =>
          value === null ? null : innerValidate(value, propertyName, nodeType, normalized),
        serializeCheck: (value, propertyName, nodeType, errorPath) =>
          value === null ? null : innerSerialize(value, propertyName, nodeType, errorPath),
      },
      options,
      false,
    );
  },

  array<T extends TSchema>(item: T, options?: PropMetaOptions<Array<Static<T>>>): TArray<T> {
    const schema = Type.Array(item);
    const itemValidator = resolvePropValidator(item);
    const itemValidate = itemValidator.validate;
    const itemSerialize = itemValidator.serializeValue;
    return finishProp(
      schema,
      {
        returnsFreshObject: itemValidator.primitive || itemValidator.returnsFreshObject,
        customNormalized: itemValidator.customNormalized,
        fastCheck(value, propertyName, nodeType, normalized) {
          if (!Array.isArray(value)) {
            throw new TypeError(`${nodeType}.${propertyName}: invalid value (Expected array).`);
          }
          const length = value.length;
          const validated = new Array<JsonValue>(length);
          for (let i = 0; i < length; i++) {
            validated[i] = itemValidate(value[i], `${propertyName}[${i}]`, nodeType, normalized);
          }
          return validated;
        },
        serializeCheck(value, propertyName, nodeType, errorPath) {
          if (!Array.isArray(value)) {
            throw new TypeError(`${nodeType}.${propertyName}: invalid value (Expected array).`);
          }
          const length = value.length;
          const validated = new Array<JsonValue>(length);
          for (let i = 0; i < length; i++) {
            validated[i] = itemSerialize(value[i], `${propertyName}[${i}]`, nodeType, `${errorPath}.${i}`);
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
    const byKey = new Map<string, CompiledObjectEntry>();
    let requiredCount = 0;
    let customNormalized = false;
    let returnsFreshObject = true;
    for (const key of Object.keys(properties)) {
      const propSchema = properties[key];
      const validator = resolvePropValidator(propSchema);
      customNormalized ||= validator.customNormalized;
      const optional = Guard.HasPropertyKey(propSchema, '~optional');
      if (!optional) {
        requiredCount++;
      }
      if (!validator.primitive && !validator.returnsFreshObject) {
        returnsFreshObject = false;
      }
      byKey.set(key, { validator, optional });
    }
    const checkObject = (
      value: unknown,
      propertyName: string,
      nodeType: string,
      errorPath: string,
      forSerialize: boolean,
      normalized?: boolean,
    ): JsonValue => {
      if (!Guard.IsObject(value) || Guard.IsArray(value) || Guard.IsClassInstance(value)) {
        throw new TypeError(`${nodeType}.${propertyName}: invalid value (Expected object).`);
      }
      const validated: JsonObject = {};
      let requiredMatched = 0;
      for (const key of Object.keys(value)) {
        const entry = byKey.get(key);
        if (!entry) {
          throw new TypeError(`${nodeType}.${propertyName}: invalid value (Unexpected property "${key}").`);
        }
        if (!entry.optional) {
          requiredMatched++;
        }
        const next = forSerialize
          ? entry.validator.serializeValue(value[key], `${propertyName}.${key}`, nodeType, `${errorPath}.${key}`)
          : entry.validator.validate(value[key], `${propertyName}.${key}`, nodeType, normalized);
        setJsonProperty(validated, key, next);
      }
      if (requiredMatched < requiredCount) {
        throw new TypeError(`${nodeType}.${propertyName}: invalid value (Missing required property).`);
      }
      return validated;
    };
    return finishProp(
      schema,
      {
        returnsFreshObject,
        customNormalized,
        fastCheck(value, propertyName, nodeType, normalized) {
          return checkObject(value, propertyName, nodeType, propertyName, false, normalized);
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
