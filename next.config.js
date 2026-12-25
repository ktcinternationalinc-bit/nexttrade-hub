/** @type {import('next').NextConfig} */
const nextConfig = {
  reactStrictMode: true,
  // 25 Dec 2026 — a Vercel build ran out of memory. Next.js turns its build worker off when a project has its own webpack part (below);
  // on again, each part of the build runs in its own process and gives its memory back.
  experimental: { webpackBuildWorker: true },
  // v55.83-VF — the PDF reader (pdfjs-dist, used in the browser by Egypt Bank to read statement PDFs) mentions the Node-only
  // "canvas" package for drawing pages. The Hub only reads the words, so that package is never needed in the bundle.
  webpack: (config) => {
    config.resolve.alias = Object.assign({}, config.resolve.alias, { canvas: false, "path2d-polyfill": false });
    return config;
  },
};

module.exports = nextConfig;
