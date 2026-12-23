import assert from "node:assert/strict";
import { readFile, stat } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { resolve, dirname } from "node:path";
import { videoSources } from "../video-config.js";
const root = fileURLToPath(new URL("../", import.meta.url));
const html = await readFile(resolve(root, "index.html"), "utf8");
const chapterButtons = [
  ...html.matchAll(
    /data-video-start="([\d.]+)"[^>]*>\s*<span>([\d:]+)<\/span\s*>/g,
  ),
];
const chapterTimes = chapterButtons.map(([, start]) => Number(start));
assert.ok(chapterTimes.length > 0, "Video chapters must have visible controls");
for (const [index, [, start, label]] of chapterButtons.entries()) {
  const time = Number(start);
  assert.ok(
    Number.isFinite(time) &&
      time >= 0 &&
      (index === 0 || time > chapterTimes[index - 1]),
    "Chapters must be chronological",
  );
  const display = `${String(Math.floor(time / 60)).padStart(2, "0")}:${String(Math.floor(time % 60)).padStart(2, "0")}`;
  assert.equal(
    label,
    display,
    "Chapter timestamp must describe its seek target",
  );
}
for (const [language, desktop] of Object.entries(videoSources)) {
  for (const [format, videoSource] of [
    ["landscape", desktop],
    ["portrait", desktop.portrait],
  ]) {
    assert.ok(videoSource, `${language} ${format} is required`);
    assert.deepEqual(
      videoSource.chapters,
      chapterTimes,
      `${language} ${format}: chapters must match visible controls`,
    );
    assert.ok(
      chapterTimes.at(-1) < videoSource.duration,
      "Chapters must stay within the video",
    );
    const manifest = resolve(root, videoSource.manifest);
    const playlist = await readFile(manifest, "utf8");
    assert.ok(
      playlist.includes("#EXT-X-ENDLIST"),
      "Published video must be complete VOD",
    );
    assert.ok(playlist.includes("#EXT-X-INDEPENDENT-SEGMENTS"));
    assert.equal(videoSource.width, format === "portrait" ? 1080 : 1920);
    assert.equal(videoSource.height, format === "portrait" ? 1620 : 1080);
    assert.equal(videoSource.fps, format === "portrait" ? 30 : 60);
    const paths = [...playlist.matchAll(/URI="([^"]+)"/g)]
      .map((m) => m[1])
      .concat(playlist.split("\n").filter((l) => l && !l.startsWith("#")));
    for (const name of paths) {
      assert.ok(!name.includes("..") && !name.includes("://"));
      const s = await stat(resolve(dirname(manifest), name));
      assert.ok(s.size > 0 && s.size <= 25 * 1024 * 1024, name);
    }
    const duration = [...playlist.matchAll(/#EXTINF:([\d.]+)/g)].reduce(
      (sum, m) => sum + Number(m[1]),
      0,
    );
    assert.ok(
      Math.abs(duration - videoSource.duration) < 0.1,
      `Video duration ${duration}`,
    );
    await stat(resolve(root, "assets/vendor/hls.light-1.7.3.min.js"));
    console.log(
      `Video ${language}: ${paths.length - 1} segments, ${duration.toFixed(2)} s, ${format} ${videoSource.width}×${videoSource.height}@${videoSource.fps}, all files within static hosting limits.`,
    );

    await stat(resolve(root, videoSource.poster));
  }
}
assert.deepEqual(Object.keys(videoSources).sort(), ["en", "zh"]);
