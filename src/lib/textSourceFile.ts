export const MAX_FILE_BYTES = 10 * 1024 * 1024;

const imageExtension = /\.(?:apng|avif|bmp|gif|heic|heif|ico|jpe?g|jxl|png|psd|svgz?|tiff?|webp)$/i;
const png = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];

function matchesImageSignature(bytes: Uint8Array, size: number): boolean {
  const ascii = (value: string, offset = 0) =>
    Array.from(value).every((ch, index) => bytes[offset + index] === ch.charCodeAt(0));
  // ASCII markers alone can also start valid prose; require binary header evidence.
  const gif = bytes.length >= 13 && (ascii('GIF87a') || ascii('GIF89a')) &&
    bytes.slice(6, 13).some((byte) => byte < 0x20 && byte !== 9 && byte !== 10 && byte !== 13);
  const webp = bytes.length >= 16 && ascii('RIFF') && ascii('WEBP', 8) &&
    (ascii('VP8 ', 12) || ascii('VP8L', 12) || ascii('VP8X', 12)) &&
    new DataView(bytes.buffer).getUint32(4, true) === size - 8;
  return png.every((byte, i) => bytes[i] === byte) ||
    (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) ||
    gif || webp;
}

export async function readTextSourceFile(file: File): Promise<string> {
  if (file.size > MAX_FILE_BYTES) {
    throw new Error(`"${file.name}" is larger than the 10 MB limit.`);
  }

  const requiresText = () => new Error(`Use a text file instead of "${file.name}".`);
  if (file.type.toLowerCase().startsWith('image/') || imageExtension.test(file.name)) {
    throw requiresText();
  }

  let signature: Uint8Array;
  try {
    signature = new Uint8Array(await file.slice(0, 16).arrayBuffer());
  } catch {
    throw new Error(`Could not read "${file.name}".`);
  }
  if (matchesImageSignature(signature, file.size)) throw requiresText();

  try {
    return await file.text();
  } catch {
    throw new Error(`Could not read "${file.name}".`);
  }
}
