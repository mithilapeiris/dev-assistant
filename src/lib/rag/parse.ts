import { extractText, getDocumentProxy } from 'unpdf'
import { chunkMarkdown, chunkPages, type Chunk } from './chunk'

export async function parseFile(file: File): Promise<Chunk[]> {
  const name = file.name.toLowerCase()
  if (name.endsWith('.pdf')) {
    const pdf = await getDocumentProxy(new Uint8Array(await file.arrayBuffer()))
    const { text } = await extractText(pdf, { mergePages: false })
    return chunkPages(text)
  }
  if (name.endsWith('.md') || name.endsWith('.markdown') || name.endsWith('.txt')) {
    return chunkMarkdown(await file.text())
  }
  throw new Error('Unsupported file type. Upload .pdf, .md or .txt')
}
