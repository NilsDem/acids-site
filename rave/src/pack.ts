// The models of the public site: one scrambled file each (made by scripts/pack-models.mjs),
// downloaded once, then kept by the browser.
import keyHex from './key.json'

const STORE = 'rave-models'
const hex = (text: string) => Uint8Array.from(text.match(/../g)!, (b) => parseInt(b, 16))

async function download(url: string, size: number, onProgress: (done: number) => void) {
  const response = await fetch(url)
  if (!response.ok || !response.body) throw new Error(`the model could not be downloaded (${response.status})`)
  const data = new Uint8Array(size)
  let at = 0
  for (const reader = response.body.getReader(); ;) {
    const { done, value } = await reader.read()
    if (done) break
    if (at + value.length > size) throw new Error('the downloaded model is not the expected one')
    data.set(value, at); at += value.length
    onProgress(at / size)
  }
  if (at !== size) throw new Error('the download stopped before the end')
  return data
}

/** Gives the files of a model, as a stand-in for fetch(). */
export async function openPack(url: string, size: number, onProgress: (done: number) => void) {
  const store = await caches.open(STORE).catch(() => null) // null: not allowed here, download every time
  const kept = await store?.match(url)
  let data = kept && new Uint8Array(await kept.arrayBuffer())
  if (data?.length !== size) {
    data = await download(url, size, onProgress)
    await store?.put(url, new Response(data)).catch(() => {}) // no room left
  }
  const key = await crypto.subtle.importKey('raw', hex(keyHex), 'AES-CTR', false, ['decrypt'])
  const plain = new Uint8Array(await crypto.subtle.decrypt({ name: 'AES-CTR', counter: data!.slice(0, 16), length: 128 }, key, data!.subarray(16) as BufferSource))
  let at = 4 + new DataView(plain.buffer).getUint32(0, true)
  const files = new Map<string, Uint8Array>()
  for (const [name, length] of JSON.parse(new TextDecoder().decode(plain.subarray(4, at)))) files.set(name, plain.subarray(at, at += length))
  return {
    downloaded: !kept,
    fetch: async (input: string | URL) => {
      const file = files.get(String(input).split('/').pop()!)
      return file ? new Response(file as BodyInit) : new Response(null, { status: 404 })
    },
  }
}
