const trailer = 0x3b;
const extension = 0x21;
const image = 0x2c;
const applicationExtension = 0xff;

/** The size of a colour table, from the flags that announce it. */
function tableSize(flags: number): number {
  return (flags & 0x80) === 0 ? 0 : 3 * 2 ** ((flags & 7) + 1);
}

/** Leaves the first picture of a moving GIF. A file that is not one, or that is damaged, is returned as it is. */
export function firstFrame(file: Buffer): Buffer {
  if (!/^GIF8[79]a$/.test(file.toString('latin1', 0, 6)) || file.length < 13) {
    return file;
  }
  const skipBlocks = (start: number) => {
    let at = start;
    for (let size = file[at]; size !== undefined && size > 0; size = file[at]) {
      at += size + 1;
    }
    return at + 1;
  };
  let at = 13 + tableSize(file[10] ?? 0);
  const parts = [file.subarray(0, at)];
  while (at < file.length) {
    const start = at;
    if (file[at] === extension) {
      const kind = file[at + 1];
      at = skipBlocks(at + 2);
      if (kind !== applicationExtension) {
        parts.push(file.subarray(start, at));
      }
    } else if (file[at] === image) {
      at = skipBlocks(at + 11 + tableSize(file[at + 9] ?? 0));
      return at > file.length
        ? file
        : Buffer.concat([...parts, file.subarray(start, at), Buffer.from([trailer])]);
    } else {
      return file;
    }
  }
  return file;
}
