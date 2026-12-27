// npm run pack: writes the models of rave/models.json to rave/packs/, ready to put online.
// One file per model, scrambled and named after its content. The page puts it back in order
// (rave/src/pack.ts): this keeps the models from being picked up elsewhere, it is not a real lock.

import { createCipheriv, createHash } from "node:crypto";
import { mkdir, readFile, readdir, rm, stat, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const rave = join(dirname(dirname(fileURLToPath(import.meta.url))), "rave");
const FILES = ["rave_encoder.model.json", "rave_encoder.contract.json", "rave_encoder.onnx", "rave_decoder.model.json", "rave_decoder.contract.json", "rave_decoder.onnx"];

// The exporter leaves notes in the .onnx files (paths on the computer that made them, source code
// lines). For each kind of ONNX message: the fields that hold notes, and those that hold other messages.
const ONNX = {
  model: { notes: [6, 14], inside: { 7: "graph", 25: "function" } },
  graph: { notes: [10, 16], inside: { 1: "node", 5: "tensor", 11: "value", 12: "value", 13: "value" } },
  function: { notes: [8, 14], inside: { 7: "node", 12: "value" } },
  node: { notes: [6, 9], inside: { 5: "attribute" } },
  attribute: { notes: [13], inside: { 5: "tensor", 6: "graph", 10: "tensor", 11: "graph" } },
  tensor: { notes: [12, 16], inside: {} },
  value: { notes: [3, 4], inside: {} },
};

function varint(value) {
  const bytes = [];
  for (; value > 127; value = Math.floor(value / 128)) bytes.push((value % 128) | 128);
  return Buffer.from([...bytes, value]);
}

function withoutNotes(data, kind) {
  const { notes, inside } = ONNX[kind];
  const kept = [];
  let at = 0;
  const read = () => {
    let value = 0, scale = 1, byte;
    do { byte = data[at++]; value += (byte & 127) * scale; scale *= 128; } while (byte & 128);
    return value;
  };
  while (at < data.length) {
    const start = at, tag = read(), field = Math.floor(tag / 8), type = tag % 8;
    if (type === 0) read();
    else if (type === 1) at += 8;
    else if (type === 5) at += 4;
    else if (type === 2) {
      const size = read(), body = data.subarray(at, at += size);
      if (notes.includes(field)) continue;
      if (inside[field]) {
        const part = withoutNotes(body, inside[field]);
        kept.push(varint(tag), varint(part.length), part);
        continue;
      }
    } else throw new Error("Not an ONNX file");
    kept.push(data.subarray(start, at));
  }
  if (at !== data.length) throw new Error("Not an ONNX file");
  return Buffer.concat(kept);
}

const key = Buffer.from(JSON.parse(await readFile(join(rave, "src/key.json"), "utf8")), "hex");
const models = JSON.parse(await readFile(join(rave, "models.json"), "utf8"));
const packs = join(rave, "packs");
await mkdir(packs, { recursive: true });

for (const model of models) {
  const folder = join(rave, "models", model.folder);
  const from = await stat(join(folder, "anira")).then(() => join(folder, "anira"), () => folder);
  const meta = JSON.parse(await readFile(join(from, "rave_meta.json"), "utf8"));
  const files = [["rave_meta.json", Buffer.from(JSON.stringify({ sr: meta.sr, latent_size: meta.latent_size }))]];
  for (const name of FILES) {
    const data = await readFile(join(from, name));
    files.push([name, name.endsWith(".onnx") ? withoutNotes(data, "model") : data]);
  }
  const list = Buffer.from(JSON.stringify(files.map(([name, data]) => [name, data.length])));
  const size = Buffer.alloc(4);
  size.writeUInt32LE(list.length);
  const plain = Buffer.concat([size, list, ...files.map(([, data]) => data)]);
  if (plain.includes("/Users/") || plain.includes("/home/")) throw new Error(`${model.id}: a path of this computer is still in the files.`);
  const start = createHash("sha256").update(plain).digest().subarray(0, 16);
  const cipher = createCipheriv("aes-128-ctr", key, start);
  const packed = Buffer.concat([start, cipher.update(plain), cipher.final()]);
  model.file = createHash("sha256").update(packed).digest("hex").slice(0, 20);
  model.size = packed.length;
  await writeFile(join(packs, model.file), packed);
  console.log(`${model.id}: ${model.file}, ${(packed.length / 1e6).toFixed(1)} MB`);
}
for (const name of await readdir(packs)) if (!models.some(({ file }) => file === name)) await rm(join(packs, name));
await writeFile(join(rave, "models.json"), `[\n${models.map((model) => `  ${JSON.stringify(model)}`).join(",\n")}\n]\n`);
