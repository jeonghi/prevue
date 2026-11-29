import { readFile } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';
import { chromium } from './projects.mjs';

const signature = Buffer.from('89504e470d0a1a0a', 'hex');

// Use the same Chromium PNG decoder for the exported design and the RN screenshot.
export async function compareFrames(page, referencePath, capturePath) {
  const images = await Promise.all([referencePath, capturePath].map(async file => {
    const data = await readFile(file);
    if (!data.subarray(0, signature.length).equals(signature)) throw new Error(`Expected a PNG file at ${file}`);
    return data.toString('base64');
  }));
  return page.evaluate(async files => {
    const [reference, capture] = await Promise.all(files.map(async data => {
      const image = new Image();
      image.src = 'data:image/png;base64,' + data;
      await image.decode();
      return image;
    }));
    const size = img => ({ width: img.naturalWidth, height: img.naturalHeight });
    const dimensions = { reference: size(reference), capture: size(capture) };
    const { width, height } = dimensions.reference;
    if (width !== capture.naturalWidth || height !== capture.naturalHeight) {
      return { ...dimensions, match: false, reason: 'dimensions' };
    }
    const context = new OffscreenCanvas(width, height).getContext('2d', { willReadFrequently: true });
    function pixels(img) {
      context.clearRect(0, 0, width, height);
      context.drawImage(img, 0, 0);
      return new Uint32Array(context.getImageData(0, 0, width, height).data.buffer);
    }
    const referencePixels = pixels(reference);
    const capturePixels = pixels(capture);
    let changedPixels = 0;
    let minX = width, minY = height, maxX = -1, maxY = -1;
    for (let i = 0; i < referencePixels.length; i++) {
      if (referencePixels[i] === capturePixels[i]) continue;
      const x = i % width;
      const y = Math.floor(i / width);
      changedPixels++;
      minX = Math.min(minX, x);
      minY = Math.min(minY, y);
      maxX = Math.max(maxX, x);
      maxY = Math.max(maxY, y);
    }
    const changedBounds = changedPixels ? { x: minX, y: minY, width: maxX - minX + 1, height: maxY - minY + 1 } : null;
    return { ...dimensions, match: changedPixels === 0, changedPixels, changedBounds };
  }, images);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const [reference, capture, ...extra] = process.argv.slice(2);
  if (!reference || !capture || extra.length) {
    console.error('Usage: node tests/react-native/compare-frame.mjs <reference.png> <capture.png>');
    process.exitCode = 2;
  } else {
    let browser;
    try {
      browser = await chromium.launch();
      const comparison = await compareFrames(await browser.newPage(), reference, capture);
      console.log(JSON.stringify(comparison));
      process.exitCode = comparison.match ? 0 : 1;
    } catch (error) {
      console.error(error.message);
      process.exitCode = 2;
    } finally {
      await browser?.close();
    }
  }
}
