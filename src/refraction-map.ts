export function makeRefractionMap(width: number, height: number, radius: number, shoulder: number) {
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
      // Sample inward along the curved rim. Neutral channels leave the face flat.
      const strength = distance > 0 ? 126 * Math.min(rim, 1) ** 2 / distance : 0;
      map.data[offset] = 128 - Math.sign(localX) * edgeX * strength;
      map.data[offset + 1] = 128 - Math.sign(localY) * edgeY * strength;
      map.data[offset + 2] = 128;
      map.data[offset + 3] = 255;
    }
  }
  context.putImageData(map, 0, 0);
  return canvas.toDataURL();
}
