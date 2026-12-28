import { build } from "esbuild";
import { cp, mkdir, readFile, rm, writeFile } from "node:fs/promises";

const out = "dist/firefox";

await rm(out, { recursive: true, force: true });
await mkdir(out, { recursive: true });
await build({
  entryPoints: ["src/background.ts", "src/content.ts", "src/popup.ts"],
  outdir: out,
  bundle: true,
  loader: { ".svg": "text" },
  format: "iife",
  target: "firefox142",
});
for (const file of ["popup.html", "popup.css", "icon.svg"]) await cp(`src/${file}`, `${out}/${file}`);

// package.json holds the version, so there is one place to bump it.
const { version } = JSON.parse(await readFile("package.json", "utf8"));
const manifest = JSON.parse(await readFile("src/manifest.json", "utf8"));
await writeFile(`${out}/manifest.json`, JSON.stringify({ ...manifest, version }, null, 2));
console.log(`Built ${out} (version ${version})`);
