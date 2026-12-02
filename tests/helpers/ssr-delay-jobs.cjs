// Isolated test only. Simulates slow catalogue I/O without any production flag.
const fs = require('node:fs/promises');
const { syncBuiltinESMExports } = require('node:module');
const readFile = fs.readFile;
fs.readFile = async function (path, ...args) {
  if (String(path).endsWith('/data/jobs.json')) await new Promise(resolve => setTimeout(resolve, 1200));
  return readFile.call(this, path, ...args);
};
syncBuiltinESMExports();
