import { createRequire } from "node:module";
import { existsSync } from "node:fs";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { join } from "node:path";

const require = createRequire(new URL("../../../app/package.json", import.meta.url));
const sharp = require("sharp");
const dir = fileURLToPath(new URL(".", import.meta.url));

const legacySource = join(dir, "..", "icon.png");
const sourcePath = existsSync(legacySource)
  ? legacySource
  : join(dir, "icon-1024.png");
const source = await readFile(sourcePath);

const imageSvg = (data, label = "ThinkDeepWide") =>
  `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1024 1024" role="img" aria-labelledby="title"><title id="title">${label}</title><image href="data:image/png;base64,${data.toString("base64")}" width="1024" height="1024" preserveAspectRatio="none"/></svg>\n`;

const imageSizes = [16, 32, 48, 64, 128, 180, 192, 256, 512, 1024];
const rendered = new Map();
for (const size of imageSizes) {
  const data =
    size === 1024
      ? source
      : await sharp(source).resize(size, size).png().toBuffer();
  rendered.set(size, data);
  await writeFile(join(dir, `icon-${size}.png`), data);
}

await writeFile(join(dir, "icon.svg"), imageSvg(rendered.get(1024)));
await writeFile(
  join(dir, "icon-small.svg"),
  imageSvg(rendered.get(32), "ThinkDeepWide small-size icon"),
);
await writeFile(
  join(dir, "mark.svg"),
  imageSvg(rendered.get(1024), "ThinkDeepWide icon"),
);
await writeFile(
  join(dir, "mark-monochrome.svg"),
  imageSvg(rendered.get(1024), "ThinkDeepWide icon"),
);
await writeFile(
  join(dir, "mark-white.svg"),
  imageSvg(rendered.get(1024), "ThinkDeepWide icon"),
);
await writeFile(
  join(dir, "icon-macos.svg"),
  imageSvg(rendered.get(1024), "ThinkDeepWide macOS icon"),
);
await writeFile(join(dir, "icon-macos-1024.png"), rendered.get(1024));

const icoSizes = [16, 32, 48, 256];
const header = Buffer.alloc(6 + icoSizes.length * 16);
header.writeUInt16LE(1, 2);
header.writeUInt16LE(icoSizes.length, 4);
let offset = header.length;
for (const [index, size] of icoSizes.entries()) {
  const data = rendered.get(size);
  const position = 6 + index * 16;
  header[position] = header[position + 1] = size === 256 ? 0 : size;
  header.writeUInt16LE(1, position + 4);
  header.writeUInt16LE(32, position + 6);
  header.writeUInt32LE(data.length, position + 8);
  header.writeUInt32LE(offset, position + 12);
  offset += data.length;
}
await writeFile(
  join(dir, "favicon.ico"),
  Buffer.concat([header, ...icoSizes.map((size) => rendered.get(size))]),
);

const iconset = join(dir, "ThinkDeepWide.iconset");
await mkdir(iconset, { recursive: true });
for (const size of [16, 32, 128, 256, 512]) {
  for (const scale of [1, 2]) {
    await sharp(source)
      .resize(size * scale, size * scale)
      .png()
      .toFile(
        join(
          iconset,
          `icon_${size}x${size}${scale === 2 ? "@2x" : ""}.png`,
        ),
      );
  }
}

const sourceDataUri = `data:image/png;base64,${source.toString("base64")}`;
const preview = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1000 960" role="img" aria-labelledby="title"><title id="title">ThinkDeepWide icon preview</title><rect width="1000" height="960" fill="#F5F4F0"/><image href="${sourceDataUri}" x="260" y="65" width="480" height="480" preserveAspectRatio="none"/><text x="500" y="620" text-anchor="middle" font-size="52" font-family="Arial, sans-serif" font-weight="600" fill="#172A59">ThinkDeepWide</text><text x="500" y="670" text-anchor="middle" font-size="23" font-family="Arial, sans-serif" fill="#172A59">Think deep. Think wide.</text></svg>\n`;
await writeFile(join(dir, "preview.svg"), preview);
await sharp(Buffer.from(preview)).png().toFile(join(dir, "preview.png"));

console.log(
  `Generated white tile PNG, ICO, macOS iconset, SVG wrappers, and preview from ${sourcePath}.`,
);
