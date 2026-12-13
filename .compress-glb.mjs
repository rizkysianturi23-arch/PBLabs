import fs from 'node:fs/promises';
import path from 'node:path';
import { NodeIO } from '@gltf-transform/core';
import { EXTMeshoptCompression } from '@gltf-transform/extensions';
import { MeshoptEncoder } from 'meshoptimizer';

const ROOT = 'public/assets';
const io = new NodeIO()
  .registerExtensions([EXTMeshoptCompression])
  .registerDependencies({ 'meshopt.encoder': MeshoptEncoder });

await MeshoptEncoder.ready;

async function walk(dir) {
  const out = [];
  for (const ent of await fs.readdir(dir, { withFileTypes: true })) {
    const p = path.join(dir, ent.name);
    if (ent.isDirectory()) out.push(...await walk(p));
    else if (ent.isFile() && ent.name.toLowerCase().endsWith('.glb')) out.push(p);
  }
  return out;
}

function counts(doc) {
  const r = doc.getRoot();
  return ['listMeshes', 'listSkins', 'listNodes', 'listAnimations']
    .map(k => r[k]().length).join('/');
}

let saved = 0, skipped = 0, failed = 0, totalBefore = 0, totalAfter = 0;
const files = await walk(ROOT);

console.log(`Memproses ${files.length} file GLB secara berurutan...`);

for (const file of files) {
  const tmp = `${file}.meshopt-tmp`;
  try {
    const before = (await fs.stat(file)).size;
    const doc = await io.read(file);
    const originalCounts = counts(doc);

    const ext = doc.createExtension(EXTMeshoptCompression).setRequired(true);
    await ext.encode();

    await io.write(tmp, doc);

    const check = await io.read(tmp);
    if (counts(check) !== originalCounts) {
      throw new Error(`Struktur berubah: ${originalCounts} -> ${counts(check)}`);
    }

    const after = (await fs.stat(tmp)).size;
    if (after < before) {
      await fs.rename(tmp, file);
      saved++;
      totalBefore += before;
      totalAfter += after;
    } else {
      await fs.unlink(tmp);
      skipped++;
    }
  } catch (e) {
    try { await fs.unlink(tmp); } catch {}
    failed++;
    console.log(`GAGAL: ${file}: ${e.message}`);
  }
}

console.log('\n=== HASIL KOMPRESI GLB ===');
console.log(`Berhasil diganti: ${saved}`);
console.log(`Tidak lebih kecil: ${skipped}`);
console.log(`Gagal/dilewati: ${failed}`);
console.log(`Ukuran sebelum (file yang diganti): ${(totalBefore / 1048576).toFixed(2)} MB`);
console.log(`Ukuran sesudah: ${(totalAfter / 1048576).toFixed(2)} MB`);
console.log(`Hemat: ${((totalBefore - totalAfter) / 1048576).toFixed(2)} MB`);
