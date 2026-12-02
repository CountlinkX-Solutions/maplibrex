import { defineConfig } from 'vitest/config';
import { fileURLToPath } from 'node:url';

// Tests live in `assets/test/`, outside `assets/js/`: `assets/js` ships in the
// Hex package and is what esbuild bundles, so nothing under it may be a test.
// They are deliberately not part of tsconfig.json either (`mix typecheck`
// covers the shipped sources only); vitest transpiles them directly.
//
// The type-level tests (`*.test-d.ts`) are the exception: `tsc` checks them,
// with test/tsconfig.json, which includes only them, against the real
// maplibre-gl types (the alias below is vitest's, not tsc's). They pin the
// signatures of the public JavaScript API (#101).
export default defineConfig({
  resolve: {
    alias: {
      'maplibre-gl': fileURLToPath(new URL('./test/mocks/maplibre-gl.ts', import.meta.url)),
      // The built maplibrex/draw (priv/static/assets/js/draw.js) imports
      // Terra Draw by name, from a directory above which no node_modules
      // has it: these are the packages assets/ installs.
      'terra-draw': fileURLToPath(new URL('./node_modules/terra-draw/dist/terra-draw.modern.js', import.meta.url)),
      'terra-draw-maplibre-gl-adapter': fileURLToPath(
        new URL('./node_modules/terra-draw-maplibre-gl-adapter/dist/terra-draw-maplibre-gl-adapter.modern.js', import.meta.url)
      )
    }
  },
  test: {
    environment: 'jsdom',
    include: ['test/**/*.test.ts'],
    clearMocks: true,
    typecheck: {
      enabled: true,
      include: ['test/**/*.test-d.ts'],
      tsconfig: './test/tsconfig.json'
    }
  }
});
