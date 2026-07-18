/**
 * Distribution ESM bundle — same pipeline as the data-grid (rollup.config.js):
 * everything bundled (lit, marked, dompurify, remend, highlight.js,
 * @lit/context), terser-minified, types emitted by the TypeScript plugin.
 */
import commonjs from "@rollup/plugin-commonjs"
import resolve from "@rollup/plugin-node-resolve"
import replace from "@rollup/plugin-replace"
import terser from "@rollup/plugin-terser"
import typescript from "@rollup/plugin-typescript"
import summary from "rollup-plugin-summary"

export default {
  input: "./src/index.ts",
  output: {
    file: "./dist/assistant-chat.js",
    format: "esm",
  },
  onwarn(warning) {
    if (warning.code !== "THIS_IS_UNDEFINED") {
      console.error(`(!) ${warning.message}`)
    }
  },
  plugins: [
    replace({ "Reflect.decorate": "undefined", preventAssignment: true }),
    commonjs({
      include: /node_modules/,
      requireReturnsDefault: "auto",
    }),
    resolve({
      browser: true,
      preferBuiltins: false,
    }),
    terser(),
    typescript({
      tsconfig: "./src/tsconfig.json",
    }),
    summary({
      showGzipSize: true,
    }),
  ],
}
