// Keep three-part versions in release metadata for older update checkers.
export function formatReleaseVersion(value) {
  return String(value ?? "").replace(/^(\d+\.\d+)\.0$/, "$1");
}
