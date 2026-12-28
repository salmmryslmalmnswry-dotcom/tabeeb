import { VERSION_MANIFEST } from "./version-manifest.js";

export function getExpectedVersion(specifier) {
  return VERSION_MANIFEST[specifier] ?? null;
}

export function isVersionCompatible(specifier, runtimeVersion) {
  const expected = getExpectedVersion(specifier);
  return expected !== null && expected === runtimeVersion;
}
