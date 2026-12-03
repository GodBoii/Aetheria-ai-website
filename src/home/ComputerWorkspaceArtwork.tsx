import { useEffect, useId, useState } from 'react';
import artwork from './computer-workspace-art.webp?inline';

const width = 264;
const height = 144;
const radius = 19;
const shoulder = 15;

function makeRefractionMap() {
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
      map.data[offset + 3] = 255;
    }
  }
  context.putImageData(map, 0, 0);
  return canvas.toDataURL();
}

export function ComputerWorkspaceArtwork() {
  const filterId = useId();
  const [map, setMap] = useState<string>();
  useEffect(() => { setMap(makeRefractionMap()); }, []);

  return (
    <svg className="home-computer-artwork" viewBox={`0 0 ${width} ${height}`} aria-hidden="true" focusable="false">
      {map && (
        <defs>
          <filter id={filterId} x="0" y="0" width="100%" height="100%" colorInterpolationFilters="sRGB">
            <feImage href={map} x="0" y="0" width={width} height={height} result="rim" />
            <feDisplacementMap in="SourceGraphic" in2="rim" scale="14" xChannelSelector="R" yChannelSelector="G" />
          </filter>
        </defs>
      )}
      <image href={artwork} width={width} height={height} preserveAspectRatio="xMidYMid slice" filter={map && `url(#${filterId})`} />
    </svg>
  );
}
