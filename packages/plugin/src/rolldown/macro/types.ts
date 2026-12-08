export interface LocalizedDescription {
  readonly default: string;
  readonly [locale: string]: string;
}

export type Label = string | LocalizedDescription;

export type SelectChoice = string | { readonly option: Label; readonly value: string };

export interface LocationValue {
  readonly mapId: number;
  readonly x: number;
  readonly y: number;
}

export type SerializedDefaultValue =
  | string
  | number
  | boolean
  | null
  | LocationValue
  | ReadonlyArray<SerializedDefaultValue>
  | SerializedDefaultRecord;

export interface SerializedDefaultRecord {
  readonly [key: string]: SerializedDefaultValue;
}

export interface EvaluatedFieldSchema {
  readonly '~kind'?: string;
  readonly type?: string;
  readonly mzType: string;
  readonly text?: Label;
  readonly desc?: Label;
  readonly parent?: string;
  readonly default?: SerializedDefaultValue;
  readonly dir?: string;
  readonly min?: number;
  readonly max?: number;
  readonly minimum?: number;
  readonly maximum?: number;
  readonly exclusiveMinimum?: number;
  readonly exclusiveMaximum?: number;
  readonly minLength?: number;
  readonly maxLength?: number;
  readonly pattern?: string;
  readonly multipleOf?: number;
  readonly minItems?: number;
  readonly maxItems?: number;
  readonly uniqueItems?: boolean;
  readonly format?: string;
  readonly additionalProperties?: boolean;
  readonly decimals?: number;
  readonly enum?: ReadonlyArray<string>;
  readonly on?: Label;
  readonly off?: Label;
  readonly options?: ReadonlyArray<SelectChoice | Label>;
  readonly items?: EvaluatedFieldSchema;
  readonly properties?: EvaluatedParametersMap;
}

export interface EvaluatedParametersMap {
  readonly [key: string]: EvaluatedFieldSchema;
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
  readonly plugindesc?: string;
  readonly author?: string;
  readonly url?: string;
  readonly help?: string;
  readonly base?: ReadonlyArray<string>;
  readonly orderAfter?: ReadonlyArray<string>;
  readonly orderBefore?: ReadonlyArray<string>;
  readonly requiredAssets?: ReadonlyArray<string>;
  readonly noteParams?: ReadonlyArray<NoteParamOption>;
}

export interface EvaluatedPluginOptions {
  readonly plugindesc?: Label;
  readonly author?: Label;
  readonly url?: Label;
  readonly help?: Label;
  readonly base?: ReadonlyArray<string>;
  readonly orderAfter?: ReadonlyArray<string>;
  readonly orderBefore?: ReadonlyArray<string>;
  readonly requiredAssets?: ReadonlyArray<string>;
  readonly noteParams?: ReadonlyArray<NoteParamOption>;
}

export interface EvaluatedCommand {
  readonly name: string;
  readonly text?: Label;
  readonly desc?: Label;
  readonly args?: EvaluatedParametersMap;
}

export interface CollectedPluginMacros {
  plugin?: EvaluatedPluginOptions;
  parameters?: EvaluatedParametersMap;
  commands: Array<EvaluatedCommand>;
}
