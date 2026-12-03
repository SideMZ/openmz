// oxlint-disable-next-line import/no-namespace -- The browser bundle exposes the full PixiJS namespace.
import type * as PIXIMod from "pixi.js";

declare global {
    const chrome: { runtime: { reload(): void } };
    interface Window {
        mozIndexedDB?: IDBFactory;
        webkitIndexedDB?: IDBFactory;
        cordova?: unknown;
    }

    interface Navigator {
        standalone?: boolean;
    }

    interface Document {
        fullScreenElement?: Element | null;
        mozFullScreen?: boolean;
        webkitFullscreenElement?: Element | null;
        cancelFullScreen?(): void;
        mozCancelFullScreen?(): void;
        webkitCancelFullScreen?(): void;
    }

    interface HTMLElement {
        requestFullScreen?(): void;
        mozRequestFullScreen?(): void;
        webkitRequestFullScreen?(flags?: number): void;
    }

    namespace RMMZ {
        type Window = RmmzWindow;
        type StorageManager = RmmzStorageManager;
    }

    var PIXI: typeof PIXIMod;

    namespace PIXI {
        type Application<R extends PIXIMod.Renderer = PIXIMod.Renderer> = PIXIMod.Application<R>;
        type BLEND_MODES = PIXIMod.BLEND_MODES;
        type BlurFilter = PIXIMod.BlurFilter;
        type CanvasSource = PIXIMod.CanvasSource;
        type Container = PIXIMod.Container;
        type ContainerChild = PIXIMod.ContainerChild;
        type DestroyOptions = PIXIMod.DestroyOptions;
        type Geometry = PIXIMod.Geometry;
        type Graphics = PIXIMod.Graphics;
        type ImageSource = PIXIMod.ImageSource;
        type Point = PIXIMod.Point;
        type Rectangle = PIXIMod.Rectangle;
        type Renderer = PIXIMod.Renderer;
        type Shader = PIXIMod.Shader;
        type TextureSource = PIXIMod.TextureSource;
        type Ticker = PIXIMod.Ticker;
        type VertexFormat = PIXIMod.VertexFormat;
        type WebGLRenderer<T extends PIXIMod.ICanvas = HTMLCanvasElement> = PIXIMod.WebGLRenderer<T>;
    }

    interface Array<T> {
        /**
         * Makes a shallow copy of the array.
         *
         * @returns {Array} A shallow copy of the array.
         */
        clone: () => this;
        /**
         * Checks whether the array contains a given element.
         *
         * @param element - The element to search for.
         * @returns {boolean} True if the array contains a given element.
         * @deprecated includes() should be used instead.
         */
        contains: (element: T) => boolean;
        /**
         * Checks whether the two arrays are the same.
         *
         * @param {Array} array - The array to compare to.
         * @returns {boolean} True if the two arrays are the same.
         */
        equals: (array: readonly unknown[]) => boolean;
        /**
         * Removes a given element from the array (in place).
         *
         * @param element - The element to remove.
         * @returns {Array} The array after remove.
         */
        remove: (element: T) => Array<T>;
    }

    interface Math {
        /**
         * Generates a random integer in the range (0, max-1).
         *
         * @memberof JsExtensions
         * @param {number} max - The upper boundary (excluded).
         * @returns {number} A random integer.
         */
        randomInt: (max: number) => number;
    }

    interface Number {
        /**
         * Returns a modulo value which is always positive.
         *
         * @memberof JsExtensions
         * @param {number} n - The divisor.
         * @returns {number} A modulo value.
         */
        mod: (n: number) => number;
        /**
         * Returns a number whose value is limited to the given range.
         *
         * @memberof JsExtensions
         * @param {number} min - The lower boundary.
         * @param {number} max - The upper boundary.
         * @returns {number} A number in the range (min, max).
         */
        clamp: (min: number, max: number) => number;
        /**
         * Makes a number string with leading zeros.
         *
         * @memberof JsExtensions
         * @param {number} length - The length of the output string.
         * @returns {string} A string with leading zeros.
         */
        padZero: (length: number) => string;
    }

    interface String {
        /**
         * Checks whether the string contains a given string.
         *
         * @memberof JsExtensions
         * @param {string} string - The string to search for.
         * @returns {boolean} True if the string contains a given string.
         * @deprecated includes() should be used instead.
         */
        contains: (string: string) => boolean;
        /**
         * Replaces %1, %2 and so on in the string to the arguments.
         *
         * @memberof JsExtensions
         * @param args - The objects to format.
         * @returns {string} A formatted string.
         */
        format: (...args: unknown[]) => string;
        /**
         * Makes a number string with leading zeros.
         *
         * @memberof JsExtensions
         * @param {number} length - The length of the output string.
         * @returns {string} A string with leading zeros.
         */
        padZero: (length: number) => string;
    }

    interface Object {
        /**
         * Copy the values of all of the enumerable own properties recursively from one or more source objects to a target object.
         * It also works for nested objects.
         *
         * @memberof JsExtensions
         * @param {object} target - The target object to copy to.
         * @param {object} source - The source object from which to copy properties.
         * @returns {object} The target object.
         */
        deepAssign: (target: object, source: object) => object;
    }

    namespace effekseer {
        type MatrixArray =
            | readonly [
                  number,
                  number,
                  number,
                  number,
                  number,
                  number,
                  number,
                  number,
                  number,
                  number,
                  number,
                  number,
                  number,
                  number,
                  number,
                  number,
              ]
            | (ArrayLike<number> & { readonly length: 16 });

        export interface EffekseerContext {
            init(webglContext: WebGLRenderingContext, settings?: object): void;
            beginDraw(): void;
            endDraw(): void;
            drawHandle(handle: EffekseerHandle): void;
            setProjectionMatrix(matrixArray: MatrixArray): void;
            setCameraMatrix(matrixArray: MatrixArray): void;
            setRestorationOfStatesFlag(flag: boolean): void;

            loadEffect(
                path: string,
                scale?: number,
                onload?: () => void,
                onerror?: (reason: string, path: string) => void,
                redirect?: (path: string) => string,
            ): EffekseerEffect;
            releaseEffect(effect: EffekseerEffect): void;

            update(): void;
            play(effect: EffekseerEffect, x?: number, y?: number, z?: number): EffekseerHandle;
            stopAll(): void;
        }

        export interface EffekseerEffect {
            isLoaded: boolean;
        }

        export interface EffekseerHandle {
            isLoaded: boolean;
            stop(): void;
            readonly exists: boolean;

            setLocation(x: number, y: number, z: number): void;
            setRotation(x: number, y: number, z: number): void;
            setScale(x: number, y: number, z: number): void;
            setSpeed(speed: number): void;
            setMatrix(matrix: Float32Array): void;
            setAllColor(red: number, green: number, blue: number, alpha: number): void;
            setDynamicInput(index: number, value: number): void;
        }
    }

    var effekseer: {
        initRuntime(path: string, onload: () => void, onerror: () => void): void;
        createContext(): effekseer.EffekseerContext;
    };

    interface VorbisDecoder {
        destroy: () => void;
        send: (arrayBuffer: ArrayBufferLike, loaded: boolean) => void;
    }

    interface VorbisDecoderConstructor {
        new (
            context: AudioContext | null,
            onDecode: (buffer: AudioBuffer) => void,
            onError: (buffer: unknown) => void,
        ): VorbisDecoder;
    }

    var VorbisDecoder: VorbisDecoderConstructor;

    var pako: {
        deflate(data: string, options: { to: "string"; level: number }): string;
        inflate(data: string, options: { to: "string" }): string;
    };

    var localforage: {
        setItem<T>(key: string, value: T): Promise<T>;
        getItem<T = unknown>(key: string): Promise<T | null>;
        removeItem(key: string): Promise<void>;
        keys(): Promise<string[]>;
    };

    interface Window {
        webkitAudioContext?: typeof AudioContext;
    }
}
