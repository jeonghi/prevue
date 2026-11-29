# Running the RN preview

## Installed plugin

Use Node 22.12 or later. Set `PREVUE` to the installed plugin directory containing `bin/prevue`. Claude Code exposes it as `${CLAUDE_PLUGIN_ROOT}`. In Codex it is three directories above the directory containing the installed `skills/codex/prevue/SKILL.md`.

```sh
(cd "$PREVUE/rn-runtime" && npm ci)
"$PREVUE/rn-runtime/node_modules/.bin/playwright" install chromium
cd /path/to/react-native-app
"$PREVUE/bin/prevue" rn doctor
"$PREVUE/bin/prevue" rn show OrderCard.preview.tsx --platform web
```

The project supplies its React, React DOM and React Native Web packages. The private preview SDK is shipped in `$PREVUE/rn-runtime/packages/react-native`. For Metro and TypeScript, add a project-owned copy of that package as a local development dependency with the app’s package manager. A native Debug Host also uses the bundled `packages/native-host` package.

## Write a preview

Place a named `definePreview` export in a sibling `*.preview.tsx` or `*.preview.jsx` file. Discovery reads the declarations with the TypeScript compiler. The renderer evaluates the selected module when the board opens. The OrderCard fixture uses local shipment data.

```tsx
import { definePreview } from '@prevue/react-native';
import { OrderCard, sampleOrder } from './OrderCard';

export const Default = definePreview({
  viewport: { width: 360, height: 320 },
  render: () => <OrderCard order={sampleOrder} />,
});
```

Add another named export for each state. A default export in `prevue.providers.tsx` supplies a project-wide provider. Each definition can supply its own `provider`, `props` and `theme`. The included [OrderCard file](../fixtures/react-native-web/OrderCard.preview.tsx) has three states and its [theme provider](../fixtures/react-native-web/prevue.providers.tsx) runs for all three.

## Repository demo

From the checkout install the optional runtime and the demo project's own dependencies.

```sh
npm ci --prefix plugin/rn-runtime
npm ci --prefix fixtures/react-native-web
(cd plugin/rn-runtime && npx playwright install chromium)
cd fixtures/react-native-web
../../plugin/bin/prevue rn doctor
../../plugin/bin/prevue rn show OrderCard.preview.tsx --platform web --lang ko
../../plugin/bin/prevue rn open --lang ko
```

Use the private viewer URL printed by show or open in the browser on the same computer. Keep that URL out of public bug reports. Working in a different directory is supported with `--project <path>`. Dependencies and the Chromium installation are explicit. A Compose-only checkout uses the existing Compose setup.

The board returns an array of local image paths, preview IDs, generation numbers and status. Focus selects a zero-based index and creates a fresh interactive session. Screenshot coordinates use image pixels. Read the PNG, edit the TSX, then call wait with the saved file. For an unambiguous save barrier, read the current generation before editing and pass it to wait.

```sh
../../plugin/bin/prevue rn board
../../plugin/bin/prevue rn wait OrderCard.tsx --after 1 --timeout 30
../../plugin/bin/prevue rn focus 0 --on
../../plugin/bin/prevue rn render
../../plugin/bin/prevue rn touch 120 140
../../plugin/bin/prevue rn scroll --direction down
../../plugin/bin/prevue rn type "부산"
../../plugin/bin/prevue rn reset
../../plugin/bin/prevue rn selection
../../plugin/bin/prevue rn stop
```

Every command accepts --help. Exit codes are 0 for success, 1 for an unsuccessful render, input, selection or wait, 2 for invalid arguments and 3 for an unavailable project or runtime. Commands return JSON, including structured code and message on errors. Project and platform determine the cache, PID, log and server. Use `rn log` for startup diagnostics.

## Compare an exported design frame with OrderCard

For a supplied Figma design, export the entire `Default` frame as a local PNG. Use the same logical viewport, export scale, fonts and theme in the preview. This fixture uses a 360 × 320 viewport and `pixelRatio: 1`, so its 1× design export should be 360 × 320 pixels. For a 2× export, set `pixelRatio: 2` in the preview and compare at 720 × 640. Multiply design coordinates and dimensions by the export scale to compare them with the inspector's image-pixel bounds.

Open the preview with `rn show OrderCard.preview.tsx`. Take `imagePath` from its ready `Default` card with matching `generation` and `imageGeneration`. Run the comparison from the repository root, passing the supplied PNG and that image path.

```sh
node tests/react-native/compare-frame.mjs /path/to/exported-frame.png /path/to/current-card.png
```

The script decodes both local PNGs in Chromium. When dimensions differ, it reports both image sizes. At matching dimensions it counts changed RGBA pixels and gives the smallest rectangle containing them. Exit 0 means identical decoded pixels, exit 1 means a difference, and exit 2 means the comparison could not run. When differences fall on text, check the fonts and text rasterization alongside the measured layout.

### Worked example

The checked-in reference is an earlier RN Web capture rendered in Chromium with a 56 px detail button. The second PNG shows the same shipment card at the fixture's usual 43 px button height. [Reference PNG](../assets/react-native/order-detail-56.png) · [Current fixture PNG](../assets/react-native/before.png)

```sh
node tests/react-native/compare-frame.mjs assets/react-native/order-detail-56.png assets/react-native/before.png
```

On the board, click the center of **상세 보기** in `Default`, then run `rn selection`. It returns `testId: order-detail` and the `Pressable` source in `OrderCard.tsx`. Record the board generation, change `styles.button.minHeight` from `43` to `56`, then run `rn wait OrderCard.tsx --after <recorded-generation>`. Compare the returned `imagePath` against the same reference and select the button again. The card is vertically centered, so changing its height also changes its top position.

| 1× measurement | Reference | Before edit | After edit |
| --- | ---: | ---: | ---: |
| Button origin (x, y) | (39, 213.5) | (39, 220) | (39, 213.5) |
| Button width × height | 282 × 56 | 282 × 43 | 282 × 56 |
| Frame pixels different from reference | 0 | 15,863 | 0 |

To replay the complete edit in a temporary project, run the selection E2E. It captures its local reference first, clicks the mismatched button in the real viewer, corrects the selected TSX and checks both the new bounds and the PNG. It also renders the same frame at 2× and verifies that comparison with the 1× reference reports a dimensions mismatch. The output directory contains all three 1× PNGs and `design-comparison.json` with the measured bounds and pixel counts.

```sh
PREVUE_DEMO_DIR="$PWD/.cache/order-card-design" node --test tests/react-native/selection.e2e.mjs
```
