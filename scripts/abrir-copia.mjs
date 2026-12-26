// Abre uma cópia de segurança (.ptbk) e grava o conteúdo em JSON.
//
//   node scripts/abrir-copia.mjs portefolio-2026-12-20.ptbk copia.json
//
// Pede a frase-chave (a BACKUP_PASSPHRASE da Vercel) ou lê-a dessa variável de
// ambiente. Não precisa de instalar nada nem de rede. O JSON fica sem cifra:
// apaga-o depois de o usares. Os relatórios do IRS saem para a pasta
// <saida>-ficheiros, ao lado do JSON.
import { createDecipheriv, scryptSync } from "node:crypto";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve, sep } from "node:path";
import { createInterface } from "node:readline/promises";
import { gunzipSync } from "node:zlib";

const [input, output] = process.argv.slice(2);
if (!input || !output) {
  console.error("Uso: node scripts/abrir-copia.mjs <copia.ptbk> <saida.json>");
  process.exit(1);
}

let passphrase = process.env.BACKUP_PASSPHRASE;
if (!passphrase) {
  const rl = createInterface({ input: process.stdin, output: process.stdout });
  passphrase = await rl.question("Frase-chave: ");
  rl.close();
}

const file = readFileSync(input);
if (file.subarray(0, 5).toString() !== "PTBK1") {
  console.error("O ficheiro não é uma cópia da app.");
  process.exit(1);
}
try {
  const key = scryptSync(passphrase, file.subarray(5, 21), 32, {
    N: 32768,
    r: 8,
    p: 1,
    maxmem: 64 * 1024 * 1024,
  });
  const decipher = createDecipheriv("aes-256-gcm", key, file.subarray(21, 33));
  decipher.setAuthTag(file.subarray(33, 49));
  const zipped = Buffer.concat([decipher.update(file.subarray(49)), decipher.final()]);
  const { files = [], ...content } = JSON.parse(gunzipSync(zipped).toString("utf8"));
  writeFileSync(output, JSON.stringify(content), { mode: 0o600 });
  console.log(`Cópia de ${content.createdAt}`);
  for (const [table, rows] of Object.entries(content.tables)) {
    console.log(`  ${table}: ${rows.length} linhas`);
  }
  const folder = resolve(`${output.replace(/\.json$/i, "")}-ficheiros`);
  for (const f of files) {
    const target = resolve(join(folder, f.path));
    if (!target.startsWith(folder + sep)) continue; // nunca escrever fora da pasta
    mkdirSync(dirname(target), { recursive: true });
    writeFileSync(target, Buffer.from(f.data, "base64"), { mode: 0o600 });
  }
  if (files.length > 0) console.log(`  ${files.length} ficheiros do IRS em ${folder}`);
} catch {
  console.error("Não abriu: frase-chave errada ou ficheiro estragado.");
  process.exit(1);
}
