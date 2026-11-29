# Project adapters

## Expo Metro web

The opt-in entry is a development file in the Expo project. Point `prevue.expo.json` at it and statically import each preview module. Keep the production entry in the project's package manifest.

```json
{ "entry": "ExpoPreviews.js" }
```

```js
import { registerExpoPreviews } from '@prevue/react-native/metro-web';
import * as cards from './MetroCard.preview';
registerExpoPreviews({ 'MetroCard.preview.tsx': cards });
```

The adapter invokes the project's Expo CLI to build a web bundle using its Metro configuration. The browser runs that bundle in an isolated context and acknowledges the requested preview and generation after a React commit. Multiple cards share one bundle for a source revision. Source saves build a fresh bundle and remount the preview. A missing entry, failed build or missing registration is an error. The fixture uses Expo SDK 54.0.38, React 19.1.0, RN 0.81.5 and RN Web 0.21.4. Other Expo SDKs and Expo Router screen bootstrapping require separate verification.

From the repository checkout:

```sh
npm ci --prefix fixtures/react-native-expo
plugin/bin/prevue rn show fixtures/react-native-expo/MetroCard.preview.tsx --platform web
```

If the local SDK is symlinked, Metro needs its real directory in watchFolders. The fixture's metro.config.js also resolves React from the app's node_modules.

## Storybook CSF

The RN Web Vite adapter discovers named stories in `*.stories.tsx` and `*.stories.jsx` by parsing their source. Chromium executes the selected story with the project's React and React Native Web. Try the delivery receipt and press **화물 인수 확인** to record receipt of the cargo. [Fixture](../fixtures/react-native-web/examples/DeliveryReceipt.stories.jsx) · [Chromium capture](../assets/react-native/storybook-delivery.png)

```sh
npm ci --prefix fixtures/react-native-web
plugin/bin/prevue rn show fixtures/react-native-web/examples/DeliveryReceipt.stories.jsx --platform web
```

| CSF feature | Behavior |
| --- | --- |
| Args and render | Story args replace matching meta args at the top level. The adapter calls the story render, then falls back to the meta render or component. A render function receives `(args, context)`. |
| Decorators | A function or an array is accepted on the meta and the story. Meta decorators wrap story decorators. Within each array the first entry is closest to the story. Both `<Story />` and `Story()` render the next layer. |
| Context updates | A decorator can call `Story({ args: { ...context.args, city }, desk: 'night' })` or use `<Story args={...} />`. Inner decorators and render receive the replacement args and custom fields. Identifiers, `parameters` and `initialArgs` keep their prepared values. Each rendered branch has its own context. |
| Parameters | Nested plain objects inherit from meta. A story replaces arrays and scalar values, including `null`. An `undefined` override keeps the inherited value. Decorators and render can read custom metadata through `context.parameters`. |
| Canvas layout | `parameters.layout` supports the default `padded` (one rem), `centered`, `fullscreen` and `none`. Layout applies to the whole decorated story. |

Render and decorators can read `args`, `initialArgs`, `parameters`, `component`, `title`, `name`, `id`, `componentId` and `viewMode` (`story`). The export name supplies the story ID even when the story has a display name. An omitted meta title uses the project-relative CSF path with the story suffix removed. These behaviors follow Storybook's story preparation and parameter inheritance. [Story preparation](https://github.com/storybookjs/storybook/blob/v10.6.1/code/core/src/preview-api/modules/store/csf/prepareStory.ts) · [Decorator composition](https://github.com/storybookjs/storybook/blob/v10.6.1/code/core/src/preview-api/modules/store/decorators.ts) · [Parameter inheritance](https://storybook.js.org/docs/writing-stories/parameters#rules-of-parameter-inheritance)

The adapter reads annotations from the selected CSF file. To share a decorator, import it and list it in the default meta. Project annotations from `.storybook/preview.*`, the Storybook manager, external addon runtimes, native hosts and Expo Metro are outside this adapter's scope. Unknown story or meta annotations, play functions, loaders, Storybook hooks and recognized addon settings such as `parameters.backgrounds` and `parameters.viewport` produce explicit errors. Set a local background in a decorator when the story needs one.

## Local native-module mocks

Place exact module names and development-only replacements in `prevue.web.json` in the project root. Restart the web preview server after changing the mapping. The target must resolve inside the selected project.

```json
{ "mocks": { "rn.device": "./mocks/device.ts" } }
```

The renderer resolves project React, React DOM and RN Web once. TypeScript path aliases and .web variants are covered by the Chromium tests. The renderer's browser blocks external requests. Supply fixture data to production-style components and explicit providers when needed.
