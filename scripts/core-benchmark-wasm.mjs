import { WASI } from 'node:wasi';
import { readFileSync } from 'node:fs';
import { basename, dirname, resolve } from 'node:path';

const fixture = resolve(process.argv[2]);
const iterations = Number(process.argv[3] || 5000);

if (!Number.isInteger(iterations) || iterations < 1 || iterations > 100000) {
    throw new Error('Invalid iterations');
}

const wasi = new WASI({
    version: 'preview1',
    args: ['core_benchmark', `/fixtures/${basename(fixture)}`, String(iterations)],
    env: {},
    preopens: { '/fixtures': dirname(fixture) }
});

const module = await WebAssembly.compile(
    readFileSync('rust/target/wasm32-wasip1/release/examples/core_benchmark.wasm')
);

const instance = await WebAssembly.instantiate(module, wasi.getImportObject());
wasi.start(instance);
