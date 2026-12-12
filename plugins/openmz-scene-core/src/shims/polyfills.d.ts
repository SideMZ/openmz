export {};

declare global {
  interface ObjectConstructor {
    // Injected by rolldown.config.ts via core-js-pure/stable/object/has-own.
    // oxlint-disable-next-line quality/no-object-parameters -- Match lib.es2022.object signature.
    hasOwn(o: object, v: PropertyKey): boolean;
  }
}
