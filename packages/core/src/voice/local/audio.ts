/** Reading recordings for the speech engine: WAV files, Opus in Ogg, and cutting long audio into pieces. */

export interface Sound {
  samples: Float32Array;
  sampleRate: number;
}

/** Read a WAV file (8 to 32 bit whole numbers or 32 bit floats) and mix all channels into one. */
export function readWav(file: Buffer): Sound {
  if (file.toString('latin1', 0, 4) !== 'RIFF' || file.toString('latin1', 8, 12) !== 'WAVE') throw new Error('This is not a WAV file.');
  let format = 0, channels = 1, sampleRate = 16000, bits = 16;
  for (let at = 12; at + 8 <= file.length; ) {
    const id = file.toString('latin1', at, at + 4);
    const size = file.readUInt32LE(at + 4);
    const body = at + 8;
    if (id === 'fmt ') {
      format = file.readUInt16LE(body);
      channels = file.readUInt16LE(body + 2) || 1;
      sampleRate = file.readUInt32LE(body + 4);
      bits = file.readUInt16LE(body + 14);
      if (format === 0xfffe && size >= 26) format = file.readUInt16LE(body + 24);
    } else if (id === 'data') {
      const bytes = bits / 8;
      if (!(format === 1 && [8, 16, 24, 32].includes(bits)) && !(format === 3 && bits === 32)) throw new Error('This kind of WAV file is not supported.');
      // A streamed file can announce more than it holds.
      const frames = Math.floor(Math.min(size, file.length - body) / bytes / channels);
      const read = (p: number): number =>
        format === 3 ? file.readFloatLE(p) : bits === 8 ? (file[p]! - 128) / 128 : bits === 16 ? file.readInt16LE(p) / 32768 : bits === 24 ? file.readIntLE(p, 3) / 8388608 : file.readInt32LE(p) / 2147483648;
      const samples = new Float32Array(frames);
      for (let i = 0; i < frames; i++) {
        let sum = 0;
        for (let c = 0; c < channels; c++) sum += read(body + (i * channels + c) * bytes);
        samples[i] = sum / channels;
      }
      return { samples, sampleRate };
    }
    at = body + size + (size % 2);
  }
  throw new Error('This WAV file holds no sound.');
}

/** Is it Opus in an Ogg file, the format of voice memos in Telegram, Discord and WhatsApp? */
export const isOggOpus = (file: Buffer): boolean => file.toString('latin1', 0, 4) === 'OggS' && file.subarray(0, 200).includes('OpusHead');

/** Take the Opus packets out of an Ogg file. Channels and pre-skip come from its header. */
export function oggOpusPackets(file: Buffer): { channels: number; preSkip: number; packets: Uint8Array[] } {
  const packets: Uint8Array[] = [];
  let parts: Buffer[] = [];
  for (let at = 0; at + 27 <= file.length && file.toString('latin1', at, at + 4) === 'OggS'; ) {
    const count = file[at + 26]!;
    let body = at + 27 + count;
    for (let i = 0; i < count; i++) {
      const len = file[at + 27 + i]!;
      parts.push(file.subarray(body, body + len));
      body += len;
      if (len === 255) continue; // the packet goes on in the next segment
      packets.push(Buffer.concat(parts));
      parts = [];
    }
    at = body;
  }
  const head = Buffer.from(packets[0] ?? []);
  if (head.toString('latin1', 0, 8) !== 'OpusHead') throw new Error('This Ogg file holds no Opus sound.');
  return { channels: head[9] || 1, preSkip: head.readUInt16LE(10), packets: packets.slice(2) };
}

/** How loud is this stretch? (root mean square) */
export function loudness(samples: Float32Array, from = 0, to = samples.length): number {
  let sum = 0;
  for (let i = from; i < to; i++) sum += samples[i]! * samples[i]!;
  return Math.sqrt(sum / Math.max(1, to - from));
}

/**
 * Cut into pieces of at most `maxSeconds`, at the quietest moment of the last third. The recogniser
 * reads 30 seconds at a time and silently ignores the rest.
 */
export function splitSound({ samples, sampleRate }: Sound, maxSeconds = 28): Float32Array[] {
  const max = Math.floor(maxSeconds * sampleRate);
  const window = Math.max(1, Math.floor(sampleRate / 10));
  const out: Float32Array[] = [];
  let from = 0;
  while (samples.length - from > max) {
    let cut = from + max;
    let quietest = Infinity;
    for (let at = from + Math.floor((max * 2) / 3); at + window <= from + max; at += window) {
      const level = loudness(samples, at, at + window);
      if (level < quietest) { quietest = level; cut = at + (window >> 1); }
    }
    out.push(samples.subarray(from, cut));
    from = cut;
  }
  out.push(samples.subarray(from));
  return out;
}
