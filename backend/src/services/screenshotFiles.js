// Where the pictures of the screenshots table are, and how to read and write
// them safely. Lesson slides live in the same volume and aren't touched here.
const fs   = require('fs');
const path = require('path');

const SCREENSHOT_DIR = path.resolve(process.env.SCREENSHOT_DIR || path.join(__dirname, '../../screenshots'));
const MIN_FREE = 0.1; // of the disk, for everything else on the server

// A path from the database or a backup file never leads out of the folder.
function fullPath(filePath, dir = SCREENSHOT_DIR) {
  const full = path.resolve(dir, String(filePath || ''));
  return full.startsWith(path.resolve(dir) + path.sep) ? full : null;
}

// The picture is there and whole. Older rows may not know their size.
async function has(row, dir) {
  const full = fullPath(row.file_path, dir);
  const stat = full && await fs.promises.stat(full).catch(() => null);
  return !!stat?.isFile() && (row.file_size == null || stat.size === row.file_size);
}

// Written beside it first, so that half a picture never looks like a whole one.
async function save(filePath, buffer, dir) {
  const full = fullPath(filePath, dir);
  if (!full) throw new Error('The picture has an address outside the screenshots folder');
  await fs.promises.mkdir(path.dirname(full), { recursive: true });
  await fs.promises.writeFile(`${full}.part`, buffer);
  await fs.promises.rename(`${full}.part`, full);
}

// Room left on the disk of a folder after keeping MIN_FREE, in bytes.
async function room(dir) {
  const disk = await fs.promises.statfs(dir);
  return (disk.bavail - disk.blocks * MIN_FREE) * disk.bsize;
}

module.exports = { SCREENSHOT_DIR, fullPath, has, save, room };
