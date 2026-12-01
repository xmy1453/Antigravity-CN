import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';

const BLOCK_SIZE = 4 * 1024 * 1024; // 4 MiB, matches @electron/asar

/**
 * Align integer up to next 4-byte boundary (Chromium Pickle alignment).
 */
function align4(n) {
  return (n + 3) & ~3;
}

/**
 * Compute Electron ASAR v3+ integrity metadata for a Buffer.
 */
export function computeIntegrity(buffer) {
  const fullHash = crypto.createHash('sha256').update(buffer).digest('hex');
  const blocks = [];
  if (buffer.length === 0) {
    blocks.push(crypto.createHash('sha256').update(Buffer.alloc(0)).digest('hex'));
  } else {
    for (let offset = 0; offset < buffer.length; offset += BLOCK_SIZE) {
      const end = Math.min(offset + BLOCK_SIZE, buffer.length);
      const chunkHash = crypto
        .createHash('sha256')
        .update(buffer.subarray(offset, end))
        .digest('hex');
      blocks.push(chunkHash);
    }
  }
  return {
    algorithm: 'SHA256',
    hash: fullHash,
    blockSize: BLOCK_SIZE,
    blocks,
  };
}

/**
 * Read ASAR archive header and data offset without loading payloads into RAM.
 * @param {string} asarPath
 * @returns {{ header: object, headerSize: number, dataOffset: number }}
 */
export function readAsarHeader(asarPath) {
  const fd = fs.openSync(asarPath, 'r');
  try {
    const sizeBuf = Buffer.alloc(8);
    const bytesRead = fs.readSync(fd, sizeBuf, 0, 8, 0);
    if (bytesRead < 8) {
      throw new Error(`Invalid ASAR file (too small): ${asarPath}`);
    }
    const sizePicklePayload = sizeBuf.readUInt32LE(0);
    if (sizePicklePayload !== 4) {
      throw new Error(`Invalid ASAR size pickle header (${sizePicklePayload}): ${asarPath}`);
    }
    const headerSize = sizeBuf.readUInt32LE(4);
    if (headerSize < 8 || headerSize > 256 * 1024 * 1024) {
      throw new Error(`Invalid ASAR header size (${headerSize}): ${asarPath}`);
    }

    const headerBuf = Buffer.alloc(headerSize);
    const headerRead = fs.readSync(fd, headerBuf, 0, headerSize, 8);
    if (headerRead < headerSize) {
      throw new Error(`Truncated ASAR header: ${asarPath}`);
    }

    const stringLen = headerBuf.readUInt32LE(4);
    if (8 + stringLen > headerSize) {
      throw new Error(`Invalid ASAR header string length (${stringLen} > ${headerSize - 8})`);
    }
    const jsonStr = headerBuf.subarray(8, 8 + stringLen).toString('utf8');
    const header = JSON.parse(jsonStr);
    return {
      header,
      headerSize,
      dataOffset: 8 + headerSize,
    };
  } finally {
    fs.closeSync(fd);
  }
}

/**
 * List all file paths inside an ASAR header tree.
 * Returns normalized POSIX-style paths (e.g. "dist/index.html").
 */
export function listAsarFiles(header) {
  const results = [];
  function walk(node, prefix) {
    if (!node || typeof node !== 'object' || !node.files) return;
    for (const [name, child] of Object.entries(node.files)) {
      const rel = prefix ? `${prefix}/${name}` : name;
      if (child.files) {
        walk(child, rel);
      } else {
        results.push({ path: rel, entry: child });
      }
    }
  }
  walk(header, '');
  return results;
}

/**
 * Look up a file entry in an ASAR header by POSIX path.
 */
export function getAsarEntry(header, filePath) {
  const parts = filePath.replace(/\\/g, '/').replace(/^\/+/, '').split('/').filter(Boolean);
  let current = header;
  for (const part of parts) {
    if (!current || !current.files || !current.files[part]) {
      return null;
    }
    current = current.files[part];
  }
  return current;
}

/**
 * Read a single file's contents from an ASAR archive as a Buffer.
 */
export function readAsarFile(asarPath, filePath, parsedHeader = null) {
  const { header, dataOffset } = parsedHeader || readAsarHeader(asarPath);
  const entry = getAsarEntry(header, filePath);
  if (!entry || entry.files) {
    throw new Error(`File not found in ASAR: ${filePath}`);
  }
  if (entry.unpacked) {
    const unpackedPath = path.join(`${asarPath}.unpacked`, filePath);
    return fs.readFileSync(unpackedPath);
  }
  const size = Number(entry.size || 0);
  if (size === 0) return Buffer.alloc(0);
  const offset = dataOffset + Number(entry.offset);
  const buf = Buffer.alloc(size);
  const fd = fs.openSync(asarPath, 'r');
  try {
    const bytesRead = fs.readSync(fd, buf, 0, size, offset);
    if (bytesRead < size) {
      throw new Error(`Unexpected EOF reading ${filePath} from ASAR`);
    }
    return buf;
  } finally {
    fs.closeSync(fd);
  }
}

/**
 * Build Chromium Pickle header buffers for an ASAR header object.
 */
function encodeAsarHeader(header) {
  const jsonBuf = Buffer.from(JSON.stringify(header), 'utf8');
  const alignedJsonLen = align4(jsonBuf.length);
  const innerPayloadSize = 4 + alignedJsonLen;
  const headerTotalSize = 4 + innerPayloadSize;

  const fullHeader = Buffer.alloc(8 + headerTotalSize, 0);
  // Outer size pickle
  fullHeader.writeUInt32LE(4, 0);
  fullHeader.writeUInt32LE(headerTotalSize, 4);
  // Inner header pickle
  fullHeader.writeUInt32LE(innerPayloadSize, 8);
  fullHeader.writeUInt32LE(jsonBuf.length, 12);
  jsonBuf.copy(fullHeader, 16);
  return fullHeader;
}

/**
 * Set a file entry inside a mutable header tree, creating parent directories if needed.
 */
function setHeaderEntry(root, posixPath, entry) {
  const parts = posixPath.replace(/\\/g, '/').replace(/^\/+/, '').split('/').filter(Boolean);
  let curr = root;
  for (let i = 0; i < parts.length - 1; i++) {
    const seg = parts[i];
    if (!curr.files) curr.files = {};
    if (!curr.files[seg] || !curr.files[seg].files) {
      curr.files[seg] = { files: {} };
    }
    curr = curr.files[seg];
  }
  if (!curr.files) curr.files = {};
  curr.files[parts[parts.length - 1]] = entry;
}

/**
 * Deep clone plain JSON tree.
 */
function cloneTree(obj) {
  return JSON.parse(JSON.stringify(obj));
}

/**
 * Create a brand-new ASAR archive from a plain Map/Object of { "path/to/file": Buffer|string }.
 * Useful for testing and packaging.
 */
export function createAsarFromFiles(filesMap, outputPath) {
  const entries = filesMap instanceof Map ? [...filesMap.entries()] : Object.entries(filesMap);
  const header = { files: {} };
  const payloadChunks = [];
  let currentOffset = 0;

  for (const [rawPath, rawContent] of entries) {
    const posixPath = rawPath.replace(/\\/g, '/').replace(/^\/+/, '');
    const buf = Buffer.isBuffer(rawContent) ? rawContent : Buffer.from(String(rawContent), 'utf8');
    const entry = {
      size: buf.length,
      offset: String(currentOffset),
      integrity: computeIntegrity(buf),
    };
    setHeaderEntry(header, posixPath, entry);
    payloadChunks.push(buf);
    currentOffset += buf.length;
  }

  const headerBuf = encodeAsarHeader(header);
  fs.mkdirSync(path.dirname(outputPath), { recursive: true });
  const fd = fs.openSync(outputPath, 'w');
  try {
    fs.writeSync(fd, headerBuf);
    for (const chunk of payloadChunks) {
      if (chunk.length > 0) fs.writeSync(fd, chunk);
    }
  } finally {
    fs.closeSync(fd);
  }
}

/**
 * Stream-repack an existing ASAR archive while replacing or adding specified files.
 * Memory-efficient: untouched files are copied directly from source FD in chunks!
 *
 * @param {string} srcAsarPath - Pristine source app.asar path
 * @param {string} dstAsarPath - Output path (should be a staging file)
 * @param {Map<string, Buffer>} replacements - Map of POSIX path -> new Buffer (replaces existing or adds new)
 */
export function repackAsarWithPatches(srcAsarPath, dstAsarPath, replacements) {
  const { header: origHeader, dataOffset: origDataOffset } = readAsarHeader(srcAsarPath);
  const newHeader = cloneTree(origHeader);

  // Track normalized replacements
  const normalizedReplacements = new Map();
  for (const [k, v] of replacements.entries()) {
    const norm = k.replace(/\\/g, '/').replace(/^\/+/, '');
    normalizedReplacements.set(norm, Buffer.isBuffer(v) ? v : Buffer.from(String(v), 'utf8'));
  }

  // First pass: collect ordered copy/write instructions and assign new offsets
  const writePlan = [];
  let nextOffset = 0;
  const seenPaths = new Set();

  function walkAndPlan(node, prefix) {
    if (!node || !node.files) return;
    for (const [name, child] of Object.entries(node.files)) {
      const rel = prefix ? `${prefix}/${name}` : name;
      if (child.files) {
        walkAndPlan(child, rel);
      } else if (child.unpacked || child.link !== undefined) {
        // Keep unpacked files and symlinks untouched
        seenPaths.add(rel);
      } else if (normalizedReplacements.has(rel)) {
        const buf = normalizedReplacements.get(rel);
        child.size = buf.length;
        child.offset = String(nextOffset);
        child.integrity = computeIntegrity(buf);
        writePlan.push({ type: 'buffer', buffer: buf });
        nextOffset += buf.length;
        seenPaths.add(rel);
      } else {
        const origOffset = Number(child.offset || 0);
        const size = Number(child.size || 0);
        child.offset = String(nextOffset);
        writePlan.push({ type: 'copy', srcOffset: origDataOffset + origOffset, size });
        nextOffset += size;
        seenPaths.add(rel);
      }
    }
  }

  walkAndPlan(newHeader, '');

  // Add brand-new files that weren't in original archive
  for (const [rel, buf] of normalizedReplacements.entries()) {
    if (!seenPaths.has(rel)) {
      setHeaderEntry(newHeader, rel, {
        size: buf.length,
        offset: String(nextOffset),
        integrity: computeIntegrity(buf),
      });
      writePlan.push({ type: 'buffer', buffer: buf });
      nextOffset += buf.length;
    }
  }

  const headerBuf = encodeAsarHeader(newHeader);
  fs.mkdirSync(path.dirname(dstAsarPath), { recursive: true });

  const srcFd = fs.openSync(srcAsarPath, 'r');
  const dstFd = fs.openSync(dstAsarPath, 'w');
  const copyChunk = Buffer.allocUnsafe(1024 * 1024); // 1 MiB reusable buffer

  try {
    fs.writeSync(dstFd, headerBuf);
    for (const op of writePlan) {
      if (op.type === 'buffer') {
        if (op.buffer.length > 0) {
          fs.writeSync(dstFd, op.buffer);
        }
      } else {
        let remaining = op.size;
        let readPos = op.srcOffset;
        while (remaining > 0) {
          const toRead = Math.min(remaining, copyChunk.length);
          const n = fs.readSync(srcFd, copyChunk, 0, toRead, readPos);
          if (n <= 0) {
            throw new Error(`Unexpected EOF while copying ASAR payload at offset ${readPos}`);
          }
          fs.writeSync(dstFd, copyChunk, 0, n);
          readPos += n;
          remaining -= n;
        }
      }
    }
  } finally {
    fs.closeSync(srcFd);
    fs.closeSync(dstFd);
  }
}

/**
 * Compute SHA-256 hash of a file on disk using streaming chunks.
 */
export function sha256File(filePath) {
  const hash = crypto.createHash('sha256');
  const fd = fs.openSync(filePath, 'r');
  const buf = Buffer.allocUnsafe(1024 * 1024);
  try {
    let bytesRead;
    while ((bytesRead = fs.readSync(fd, buf, 0, buf.length, null)) > 0) {
      hash.update(buf.subarray(0, bytesRead));
    }
    return hash.digest('hex');
  } finally {
    fs.closeSync(fd);
  }
}
