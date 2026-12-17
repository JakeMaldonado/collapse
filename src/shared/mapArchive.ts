import fs from 'node:fs/promises'
import { PMTiles, TileType, type RangeResponse, type Source } from 'pmtiles'

/** Reads byte ranges of a PMTiles archive straight from disk. */
export class FileSource implements Source {
  constructor(private readonly file: string) {}
  getKey(): string {
    return this.file
  }
  async getBytes(offset: number, length: number): Promise<RangeResponse> {
    const handle = await fs.open(this.file, 'r')
    try {
      const buffer = Buffer.alloc(length)
      const { bytesRead } = await handle.read(buffer, 0, length, offset)
      return { data: buffer.buffer.slice(buffer.byteOffset, buffer.byteOffset + bytesRead) as ArrayBuffer }
    } finally {
      await handle.close()
    }
  }
}

/** Check the actual root index and byte ranges, without loading gigabytes of tiles into memory. */
export async function mapArchiveProblem(file: string): Promise<string | null> {
  try {
    const info = await fs.stat(file)
    if (!info.isFile()) return 'Expected a regular file.'
    const header = await new PMTiles(new FileSource(file)).getHeader()
    if (header.specVersion !== 3 || header.tileType !== TileType.Mvt) return 'Expected a PMTiles v3 vector map.'
    const sections = [
      [header.rootDirectoryOffset, header.rootDirectoryLength],
      [header.leafDirectoryOffset, header.leafDirectoryLength ?? 0],
      [header.jsonMetadataOffset, header.jsonMetadataLength],
      [header.tileDataOffset, header.tileDataLength ?? 0],
    ] as const
    if (!header.tileDataLength || !header.rootDirectoryLength ||
        sections.some(([offset, length]) => !Number.isSafeInteger(offset + length) || offset + length > info.size)) {
      return 'Map is truncated or missing tile data.'
    }
    return null
  } catch (error) {
    console.warn('Offline map check failed', file, error)
    return 'Cannot read the PMTiles archive. Check the file or restore a working copy.'
  }
}
