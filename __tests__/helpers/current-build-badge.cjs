// The badge follows the first entry. A literal version would stop advancing at the next deployment.
module.exports = function currentBadge(page, history, expectedEntry) {
  return /import\s+WhatsNewWidget,\s*\{\s*BUILD_HISTORY\s*\}\s*from\s*['"][^'"]*\/WhatsNewWidget['"]/.test(page) &&
    /<span\b[^>]*>\s*\{BUILD_HISTORY\[0\]\.version\}\s*<\/span>/.test(page) &&
    /export const BUILD_HISTORY\s*=\s*\[\s*\{\s*version:\s*'v\d+\.\d+-[A-Z]+(?:\.\d+)?'/.test(history) &&
    history.includes("version: 'v55.83-" + expectedEntry + "'")
}
