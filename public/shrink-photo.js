// shrinkPhoto(file): a phone photo made small enough to upload, in the browser.
//
// A camera original is 3-12 MB (48 MP on newer phones, HEIC on iPhone). Sent
// as-is it takes long enough on a phone connection for the upload to drop, or
// it passes the server's body limit, and the runtime AI reads only PNG, JPEG,
// WebP and GIF. So shrink every photo before it leaves the page: redrawn to at
// most 1568 px on the long edge (what vision models read anyway) as a JPEG at
// 0.8, usually 200-500 KB. A file already that small is sent as it is, but never
// with its notes (where and when it was taken), so a picture taken at home does
// not carry the address: a JPEG with notes is redrawn, and a PNG, WebP or GIF has
// them cut out. A big PNG or WebP is redrawn as a PNG, so a logo keeps its
// transparency. A GIF may be animated and a canvas keeps one frame, so a GIF is
// never redrawn: one up to 1 MB is sent, a bigger one is refused.
//
//   <script src="/shrink-photo.js"></script>
//
//   input.addEventListener('change', async () => {
//     try {
//       const photo = await shrinkPhoto(input.files[0]);
//       // photo.dataUrl for JSON bodies and the runtime AI, photo.blob for FormData
//       await fetch('/api/photos', { method: 'POST', headers: { 'Content-Type': 'application/json' },
//         body: JSON.stringify({ image: photo.dataUrl }) });
//     } catch (e) {
//       showError(e.message); // e.g. a HEIC this browser cannot open
//     }
//   });
//
// Resolves { dataUrl, blob, width, height, type }. Rejects with a message fit
// to show the person when this browser cannot open the file.
(function () {
  const MAX_EDGE = 1568;
  const QUALITY = 0.8;
  const KEEP_BYTES = 1024 * 1024;
  const KEEP_TYPES = ['image/jpeg', 'image/png', 'image/webp', 'image/gif'];
  const CLEAR_TYPES = ['image/png', 'image/webp'];
  const GIF_KEEPS = ['NETSCAPE2.0', 'ANIMEXTS1.0', 'ICCRGBG1012']; // how often it repeats, and its colours

  /**
   * The same for a GIF: its frames, the letters it draws, their timing and GIF_KEEPS stay
   * byte for byte. The rest is notes: comments, an editor's record (it can say where a photo was taken),
   * and whatever follows the end.
   */
  function gifWithoutNotes(file, bytes, text) {
    const colours = (packed) => (packed & 0x80 ? 3 << ((packed & 7) + 1) : 0);
    const past = (at) => { while (bytes[at]) at += bytes[at] + 1; return at + 1; }; // blocks, up to the empty one
    let at = 13 + colours(bytes[10]);
    const kept = [bytes.slice(0, at)];
    while (bytes[at] === 0x2c || bytes[at] === 0x21) { // a frame, or something beside it. Browsers stop at anything else
      const from = at;
      const frame = bytes[at] === 0x2c;
      at = past(frame ? at + 11 + colours(bytes[at + 9]) : at + 2);
      const kind = bytes[from + 1];
      if (frame || kind === 0xf9 || kind === 0x01 || (kind === 0xff && GIF_KEEPS.includes(text(from + 3, from + 14)))) kept.push(bytes.slice(from, at));
    }
    if (kept.reduce((sum, part) => sum + part.length, 1) >= bytes.length) return file;
    return new Blob([...kept, new Uint8Array([0x3b])], { type: file.type });
  }

  /**
   * A small photo without its notes: the file itself when it has none, a copy with
   * them cut out (PNG, WebP and GIF keep them in parts of their own, so the picture,
   * moving or not, stays byte for byte), or null when it has to be redrawn (a
   * JPEG's notes also say which way up it is, and a redraw settles that).
   */
  async function withoutNotes(file) {
    const bytes = new Uint8Array(await file.arrayBuffer());
    const text = (from, to) => new TextDecoder('latin1').decode(bytes.subarray(from, to));
    const png = text(1, 4) === 'PNG';
    const webp = text(0, 4) === 'RIFF' && text(8, 12) === 'WEBP';
    if (text(0, 4) === 'GIF8') return gifWithoutNotes(file, bytes, text);
    if (!png && !webp) return /Exif\0|ns\.adobe\.com\/xap|Photoshop 3\.0/.test(text(0, bytes.length)) ? null : file;
    const view = new DataView(bytes.buffer);
    const notes = png ? ['eXIf', 'tEXt', 'zTXt', 'iTXt', 'tIME'] : ['EXIF', 'XMP '];
    const kept = [];
    let at = png ? 8 : 12;
    let cut = false;
    while (at + 8 <= bytes.length) {
      const name = png ? text(at + 4, at + 8) : text(at, at + 4);
      const size = png ? view.getUint32(at) + 12 : view.getUint32(at + 4, true) + 8;
      const end = Math.min(at + size + (webp ? size % 2 : 0), bytes.length);
      if (notes.includes(name)) cut = true;
      else kept.push([at, end, name]);
      at = end;
      if (name === 'IEND') break; // nothing after it is picture
    }
    if (!cut) return file;
    const head = bytes.slice(0, png ? 8 : 12);
    const parts = kept.map(([from, to, name]) => {
      const part = bytes.slice(from, to);
      if (webp && name === 'VP8X') part[8] &= ~0x0c; // the header's "has EXIF" and "has XMP"
      return part;
    });
    if (webp) new DataView(head.buffer).setUint32(4, 4 + parts.reduce((sum, part) => sum + part.length, 0), true);
    return new Blob([head, ...parts], { type: file.type });
  }

  function readAsDataUrl(blob) {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(reader.result);
      reader.onerror = () => reject(reader.error || new Error('The photo could not be read.'));
      reader.readAsDataURL(blob);
    });
  }

  function load(src) {
    return new Promise((resolve, reject) => {
      const img = new Image();
      img.onload = () => (img.naturalWidth > 0 && img.naturalHeight > 0 ? resolve(img) : reject(new Error('empty image')));
      img.onerror = () => reject(new Error('not decoded'));
      img.src = src;
    });
  }

  // Decoded by the browser, or a clear refusal. A blob: URL keeps a 12 MB
  // photo out of a base64 string; a page whose Content-Security-Policy allows
  // only `img-src data:` (helmet's default) refuses blob:, so the data URL is
  // the fallback.
  async function decode(file, label) {
    const url = URL.createObjectURL(file);
    try {
      return await load(url);
    } catch {
      try {
        return await load(await readAsDataUrl(file));
      } catch {
        throw new Error(`This browser can't open this photo (${label}). Choose a JPEG or PNG instead.`);
      }
    } finally {
      URL.revokeObjectURL(url);
    }
  }

  function formatLabel(file) {
    const fromType = (file.type || '').split('/')[1];
    const fromName = /\.([a-z0-9]+)$/i.exec(file.name || '');
    return (fromType || (fromName && fromName[1]) || 'unknown format').toUpperCase();
  }

  async function shrinkPhoto(file) {
    if (!(file instanceof Blob)) throw new TypeError('shrinkPhoto needs a File, e.g. input.files[0]');
    const img = await decode(file, formatLabel(file));
    const w = img.naturalWidth;
    const h = img.naturalHeight;
    const scale = Math.min(1, MAX_EDGE / Math.max(w, h));
    const asItIs = async (blob) => ({ dataUrl: await readAsDataUrl(blob), blob, width: w, height: h, type: file.type });
    if (file.type === 'image/gif') {
      if (file.size > KEEP_BYTES) throw new Error('This GIF is too large to send (over 1 MB). Choose a smaller one.');
      const clean = await withoutNotes(file);
      if (clean) return asItIs(clean); // null: not a GIF inside, so it is redrawn as a photo is
    }
    if (scale === 1 && file.size <= KEEP_BYTES && KEEP_TYPES.includes(file.type)) {
      const clean = await withoutNotes(file);
      if (clean) return asItIs(clean);
    }
    const clear = CLEAR_TYPES.includes(file.type);
    const type = clear ? 'image/png' : 'image/jpeg';
    const canvas = document.createElement('canvas');
    canvas.width = Math.round(w * scale);
    canvas.height = Math.round(h * scale);
    const ctx = canvas.getContext('2d');
    if (!clear) {
      ctx.fillStyle = '#fff'; // a JPEG has no transparency: clear areas turn white, not black
      ctx.fillRect(0, 0, canvas.width, canvas.height);
    }
    ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
    const blob = await new Promise((resolve) => canvas.toBlob(resolve, type, QUALITY));
    if (!blob) throw new Error('This photo could not be resized here. Try a smaller photo.');
    return { dataUrl: await readAsDataUrl(blob), blob, width: canvas.width, height: canvas.height, type };
  }

  window.shrinkPhoto = shrinkPhoto;
})();
