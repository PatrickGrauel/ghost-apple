import { build } from "esbuild";
import { cp, mkdir, readFile, rm, writeFile } from "node:fs/promises";

// Another folder can be given, to try something without touching a loaded copy.
const root = process.argv[2] ?? "dist";
// package.json holds the version, so there is one place to bump it.
const { version } = JSON.parse(await readFile("package.json", "utf8"));
const firefoxManifest = { ...JSON.parse(await readFile("src/manifest.json", "utf8")), version };

/** src/manifest.json is written for Firefox. This is what Chrome needs instead. */
function chromeManifest() {
  const { browser_specific_settings: _, ...manifest } = structuredClone(firefoxManifest);
  delete manifest.action.default_area;
  // Chrome does not accept SVG here.
  const icons = Object.fromEntries([16, 32, 48, 128].map((size) => [size, `icons/${size}.png`]));
  return {
    ...manifest,
    minimum_chrome_version: "127",
    background: { service_worker: "background.js" },
    action: { ...manifest.action, default_icon: icons },
    icons,
  };
}

async function buildFor(browser: string, target: string, manifest: object): Promise<string> {
  const out = `${root}/${browser}`;
  await rm(out, { recursive: true, force: true });
  await mkdir(out, { recursive: true });
  await build({
    entryPoints: ["background", "content", "popup", "welcome"].map((name) => `src/${name}.ts`),
    outdir: out,
    bundle: true,
    loader: { ".svg": "text" },
    format: "iife",
    target,
  });
  for (const file of ["popup.html", "popup.css", "welcome.html", "welcome.css", "theme.css", "icon.svg"]) {
    await cp(`src/${file}`, `${out}/${file}`);
  }
  await writeFile(`${out}/manifest.json`, JSON.stringify(manifest, null, 2));
  console.log(`Built ${out} (version ${version})`);
  return out;
}

await buildFor("firefox", "firefox142", firefoxManifest);
const chrome = await buildFor("chrome", "chrome127", chromeManifest());
await cp("src/icons", `${chrome}/icons`, { recursive: true });
