// Select once per playback; rotating a phone must not restart its video.
export const portraitQuery =
  "(max-width: 760px), (pointer: coarse) and (max-width: 1100px)";
export function selectVideoSource(sources, language, prefersPortrait) {
  const desktop = sources[language] ?? sources.en ?? sources.zh;
  return prefersPortrait && desktop.portrait ? desktop.portrait : desktop;
}
