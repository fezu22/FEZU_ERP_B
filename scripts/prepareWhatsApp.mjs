// Cloudflare only runs WebAssembly that is part of the upload, while baileys-core reads its file
// from disk. This makes a copy of baileys-core that imports the file. wrangler runs it before
// every build.
import { copyFileSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'

const from = new URL('../node_modules/baileys-core/dist/', import.meta.url)
const to = new URL('../.generated/', import.meta.url)

let source = readFileSync(new URL('index.js', from), 'utf8')
const replace = (before, after) => {
  if (source.split(before).length !== 2) throw new Error(`baileys-core changed, update scripts/prepareWhatsApp.mjs: ${before}`)
  source = source.replace(before, () => after)
}
replace('import { readFileSync } from "node:fs";', 'import wasmFile from "./baileysCore.wasm";')
replace('return new WebAssembly.Module(readWasm(location));', 'return wasmFile;')
replace('new URL("./wasm/simd.wasm", import.meta.url)', '"simd"')
replace('new URL("./wasm/nosimd.wasm", import.meta.url)', '"simd"')

mkdirSync(to, { recursive: true })
writeFileSync(new URL('baileysCore.js', to), source)
copyFileSync(new URL('wasm/simd.wasm', from), new URL('baileysCore.wasm', to))
