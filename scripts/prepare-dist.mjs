/**
 * Prepares the publishable package in dist/ — same flat layout as the
 * data-grid: its own dist/package.json (main/types pointing at local files),
 * copied README and custom-elements.json in place.
 */
import fs from "node:fs"

const root = JSON.parse(fs.readFileSync("package.json", "utf8"))

const pkg = {
  name: root.name,
  version: root.version,
  description: root.description,
  type: "module",
  license: root.license,
  main: "assistant-chat.js",
  module: "assistant-chat.js",
  types: "index.d.ts",
  exports: {
    ".": {
      types: "./index.d.ts",
      default: "./assistant-chat.js",
    },
    "./assistant-chat.min.js": "./assistant-chat.min.js",
  },
  customElements: "custom-elements.json",
  sideEffects: true,
}

fs.writeFileSync("dist/package.json", JSON.stringify(pkg, null, 2) + "\n")
fs.copyFileSync("README.md", "dist/README.md")
if (fs.existsSync("custom-elements.json")) {
  fs.copyFileSync("custom-elements.json", "dist/custom-elements.json")
}
console.log("dist/ ready to publish (npm publish ./dist)")
