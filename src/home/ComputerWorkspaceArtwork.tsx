import { useEffect, useId, useState } from 'react';
import { makeRefractionMap } from '../refraction-map';
import artwork from './computer-workspace-art.webp?inline';

const width = 264;
const height = 144;
const radius = 19;
const shoulder = 15;

export function ComputerWorkspaceArtwork() {
  const filterId = useId();
  const [map, setMap] = useState<string>();
  useEffect(() => { setMap(makeRefractionMap(width, height, radius, shoulder)); }, []);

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
