function rasterizeRim(width: number, height: number, radius: number, shoulder: number,
  paint: (pixels: Uint8ClampedArray, offset: number, x: number, y: number, rim: number) => void) {
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const context = canvas.getContext('2d');
  if (!context) return undefined;
  const map = context.createImageData(width, height);

  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const localX = x + 0.5 - width / 2;
      const localY = y + 0.5 - height / 2;
      const edgeX = Math.max(0, Math.abs(localX) - (width / 2 - radius));
      const edgeY = Math.max(0, Math.abs(localY) - (height / 2 - radius));
      const distance = Math.hypot(edgeX, edgeY);
      const rim = Math.max(0, (distance - radius + shoulder) / shoulder);
      const offset = (y * width + x) * 4;
      const normalX = distance > 0 ? Math.sign(localX) * edgeX / distance : 0;
      const normalY = distance > 0 ? Math.sign(localY) * edgeY / distance : 0;
      paint(map.data, offset, normalX, normalY, Math.min(rim, 1));
    }
  }
  context.putImageData(map, 0, 0);
  return canvas.toDataURL();
}

export function makeRefractionMap(width: number, height: number, radius: number, shoulder: number) {
  return rasterizeRim(width, height, radius, shoulder, (pixels, offset, x, y, rim) => {
    // Sample inward along the curved rim. Neutral channels leave the face flat.
    const strength = 126 * rim ** 2;
    pixels[offset] = 128 - x * strength;
    pixels[offset + 1] = 128 - y * strength;
    pixels[offset + 2] = 128;
    pixels[offset + 3] = 255;
  });
}

export function makeGlassReflection(width: number, height: number, radius: number, shoulder: number) {
  return rasterizeRim(width, height, radius, shoulder, (pixels, offset, x, y, rim) => {
    // A grazing-angle reflection, lit from opposite sides in blue and violet.
    const incidence = x * 0.44 + y * 0.9;
    const blue = Math.max(0, -incidence) ** 3;
    const violet = Math.max(0, incidence) ** 4;
    pixels[offset] = 43 + 108 * violet;
    pixels[offset + 1] = 91 + 63 * blue;
    pixels[offset + 2] = 245;
    pixels[offset + 3] = rim ** 4 * (154 * blue + 139 * violet);
  });
}
