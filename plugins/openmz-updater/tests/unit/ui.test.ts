import type { TestContext } from 'vitest';
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { runInNewContext } from 'node:vm';
import { gzipSync } from 'node:zlib';
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { test } from 'vitest';
import { coreScripts, manifestSchema, runtimeFormat, statePath } from '@openmz-internal/release-spec';
import { createTarBuffer } from '@openmz-internal/release-spec/tar';
import { buildUpdater } from '../../scripts/build.ts';
import { resolvePluginName } from '../../src/ui/env.ts';
import { resolveUpdaterLocale } from '../../src/ui/i18n.ts';
import { wrapMessageLines, wrapTextLine } from '../../src/ui/presenter.ts';

const require = createRequire(import.meta.url);

test('resolveUpdaterLocale maps Chinese and fallback locales', () => {
  assert.equal(resolveUpdaterLocale('zh_CN'), 'zh');
  assert.equal(resolveUpdaterLocale('zh-TW'), 'zh');
  assert.equal(resolveUpdaterLocale('en_US'), 'en');
  assert.equal(resolveUpdaterLocale(undefined), 'en');
});

test('resolvePluginName extracts decoded plugin names from script URLs', () => {
  assert.equal(resolvePluginName('file:///game/js/plugins/OpenMzUpdater.js'), 'OpenMzUpdater');
  assert.equal(resolvePluginName('file:///game/js/plugins/My%20Updater.js'), 'My Updater');
  assert.equal(resolvePluginName(''), 'OpenMzUpdater');
});

const mono = (value: string) => value.length;
class Rectangle {}

test('wrapTextLine wraps words, paths, and unbroken strings predictably', () => {
  assert.deepEqual(wrapTextLine('alpha beta gamma', 10, mono), ['alpha beta', 'gamma']);
  assert.deepEqual(wrapTextLine('js_backup/20260101/main.js', 12, mono), ['js_backup/', '20260101/', 'main.js']);
  assert.deepEqual(wrapTextLine('abcdefghij', 4, mono), ['abcd', 'efgh', 'ij']);
  assert.deepEqual(wrapMessageLines(['line1\r\nline2', 'line3'], 20, mono), ['line1', 'line2', 'line3']);
});

test('Scene_Title ignores background checks while scene is changing and adapts confirm columns', async (t: TestContext) => {
  const root = await mkdtemp(join(tmpdir(), 'openmz-ui-'));
  t.onTestFinished(() => rm(root, { recursive: true, force: true }));

  const pluginFile = await buildUpdater({ outFile: join(root, 'OpenMzUpdater.js') });
  const updaterSource = await readFile(pluginFile, 'utf8');

  const projectRoot = join(root, 'project');
  const releaseDir = join(root, 'release');
  await mkdir(join(projectRoot, 'js'), { recursive: true });
  await mkdir(releaseDir, { recursive: true });

  const meta = {
    name: 'OpenMZ' as const,
    version: '1.2.3',
    format: runtimeFormat,
    pixiVersion: '8.23.0',
  };
  const archive = gzipSync(
    createTarBuffer([
      ...coreScripts.map((name) => ({
        relativePath: `js/${name}`,
        content: Buffer.from('new'),
      })),
      { relativePath: 'js/libs/pixi.js', content: Buffer.from('pixi') },
      { relativePath: statePath, content: Buffer.from(JSON.stringify(meta)) },
    ]),
  );
  await writeFile(join(releaseDir, 'openmz.tar.gz'), archive);
  const manifestPath = join(releaseDir, 'manifest.json');
  await writeFile(
    manifestPath,
    JSON.stringify({
      schemaVersion: manifestSchema,
      ...meta,
      archive: {
        url: 'openmz.tar.gz',
        size: archive.length,
        sha256: createHash('sha256').update(archive).digest('hex'),
      },
    }),
  );

  interface FakeWindow {
    openness: number;
    height: number;
    innerWidth: number;
  }
  // oxlint-disable-next-line unicorn/consistent-function-scoping -- The engine fixture owns this prototype.
  function FakeWindowBase(this: FakeWindow) {
    this.openness = 255;
    this.height = 0;
    this.innerWidth = 500;
  }
  FakeWindowBase.prototype.initialize = function () {};

  function FakeHorzCommand(this: FakeWindow) {
    FakeWindowBase.call(this);
  }
  FakeHorzCommand.prototype = Object.create(FakeWindowBase.prototype);
  FakeHorzCommand.prototype.constructor = FakeHorzCommand;
  FakeHorzCommand.prototype.deactivate = function () {};
  FakeHorzCommand.prototype.refresh = function () {};
  FakeHorzCommand.prototype.select = function () {};
  FakeHorzCommand.prototype.addCommand = function () {};
  FakeHorzCommand.prototype.setHandler = function () {};
  FakeHorzCommand.prototype.open = function () {};
  FakeHorzCommand.prototype.activate = function () {};
  FakeHorzCommand.prototype.close = function () {};
  class FakeSceneTitle {
    declare checkOpenMzUpdate: () => Promise<void>;
    declare showOpenMzMessage: (title: string, lines: Array<string>) => void;
    declare showOpenMzCommands: (commands: Array<[string, string]>) => void;
    declare createOpenMzUpdater: () => void;
    declare _openMzConfirmWindow?: {
      maxCols: () => number;
      setCommands: (commands: Array<[string, string]>) => void;
    };
    create() {}
    isBusy() {
      return false;
    }
    terminate() {}
    calcWindowHeight() {
      return 64;
    }
    addWindow() {}
  }

  let sceneChanging = false;
  interface TestSceneManager {
    _scene?: FakeSceneTitle;
    isSceneChanging(): boolean;
  }
  const manager: TestSceneManager = {
    isSceneChanging: () => sceneChanging,
  };

  runInNewContext(updaterSource, {
    require,
    URL,
    AbortController,
    setTimeout,
    clearTimeout,
    Graphics: { boxWidth: 816, boxHeight: 624 },
    Rectangle,
    PluginManager: {
      parameters: () => ({ manifestUrl: pathToFileURL(manifestPath).href }),
    },
    Scene_Title: FakeSceneTitle,
    SceneManager: manager,
    Window_Base: FakeWindowBase,
    Window_HorzCommand: FakeHorzCommand,
    Utils: { isNwjs: () => true },
    document: { currentScript: { src: 'file:///js/plugins/OpenMzUpdater.js' } },
    window: {
      location: {
        protocol: 'file:',
        href: pathToFileURL(join(projectRoot, 'index.html')).href,
      },
    },
    $dataSystem: { locale: 'en_US' },
  });

  const scene = new FakeSceneTitle();
  manager._scene = scene;
  const shown: Array<string> = [];
  scene.showOpenMzMessage = (title) => shown.push(title);
  scene.showOpenMzCommands = () => {};

  // When scene is transitioning out, background check must not display UI.
  sceneChanging = true;
  await scene.checkOpenMzUpdate();
  assert.deepEqual(shown, []);

  // When scene is active, check displays UI.
  sceneChanging = false;
  await scene.checkOpenMzUpdate();
  assert.equal(shown.length, 1);

  // Confirm window adapts column count between 1 and 2 commands.
  scene.createOpenMzUpdater();
  scene._openMzConfirmWindow!.setCommands([['Continue', 'close']]);
  assert.equal(scene._openMzConfirmWindow!.maxCols(), 1);
  scene._openMzConfirmWindow!.setCommands([
    ['Update', 'update'],
    ['Continue', 'close'],
  ]);
  assert.equal(scene._openMzConfirmWindow!.maxCols(), 2);
});
