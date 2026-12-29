// Bundles index.html and src/ into one shareable file: node build.js
const fs = require('node:fs');
const path = require('node:path');
const read = (file) => fs.readFileSync(path.join(__dirname, file), 'utf8');
const html = read('index.html')
  .replace(/<link rel="stylesheet" href="([^"]+)">/, (_, file) => `<style>\n${read(file)}</style>`)
  .replace(/<script src="([^"]+)"><\/script>/g, (_, file) => `<script>\n${read(file)}</script>`);
fs.writeFileSync(path.join(__dirname, 'claim-check-demo.html'), html);
