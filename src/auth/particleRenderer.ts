// Each point occupies six floats. Only time and viewport uniforms change during animation.
const vertex = `#version 300 es
layout(location=0) in vec3 position;
layout(location=1) in vec3 detail;
uniform vec2 bounds, center;
uniform float time, density, scale, speed, opacity, markSize;
uniform bool small, space, backdrop;
uniform vec3 palette[6];
out vec4 tint;
out float shoulder;
void main() {
  float x = position.x, y = position.y, z = position.z;
  int hue = int(detail.z);
  vec2 pixel;
  float alpha, diameter;
  bool bright;
  if (backdrop) {
    float flare = detail.x;
    bool dust = detail.y > 0.;
    pixel = mod(position.xy * bounds - time * speed * (vec2(2.,1.) + z * vec2(13.,8.)), bounds);
    vec2 edge = min(pixel, bounds - pixel);
    bright = space && !dust && flare > .988;
    diameter = bright ? 8. : 1.5 + flare * flare * (dust ? 1.5 : 3.1);
    float twinkle = .86 + sin(time * (1. + flare) + x * 6.2831853) * .14;
    alpha = (dust ? .16 + z * .29 : .23 + z * .59) * twinkle * clamp(min(edge.x,edge.y)/18.,0.,1.) * opacity;
  } else {
    float yaw = .23 + sin(time * .7) * .15;
    float roll = .2 + sin(time * .83) * .06;
    vec2 rotated = mat2(cos(yaw),-sin(yaw),sin(yaw),cos(yaw)) * position.xz;
    float zoom = 1. / (1. - rotated.y * .27);
    float size = detail.y;
    float drift = sin(time * (1.15 + size) + detail.x) * (small ? .65 : 1.35);
    pixel = center + mat2(cos(roll),sin(roll),-sin(roll),cos(roll)) * vec2(rotated.x,y)
      * scale * zoom + drift * vec2(1.,.3);
    float band = sin(x * 4.3 - y * 2.7 + rotated.y * 5. - time * .72);
    float light = clamp(.56 + band * .24 + rotated.y * .4, 0., 1.);
    hue = band > .69 ? 4 : band < -.35 ? (hue % 2 == 0 ? 0 : 5) : hue;
    bright = size > .96 && light > .47;
    diameter = ((small ? 1.45 : 1.8) + size * size * 2.7 + (bright ? 2.1 : 0.))
      * zoom * (space && small ? markSize : 1.);
    alpha = .36 + light * .63;
  }
  gl_Position = vec4((pixel / bounds * 2. - 1.) * vec2(1.,-1.),0.,1.);
  gl_PointSize = diameter * density;
  tint = vec4(palette[hue], alpha);
  shoulder = bright ? .26 : .1;
}`;

const fragment = `#version 300 es
precision mediump float;
in vec4 tint;
in float shoulder;
out vec4 color;
void main() {
  float r = length(gl_PointCoord - .5) * 2.;
  float glow = r < .25 ? mix(1.,.9,r/.25) : r < .52 ? mix(.9,shoulder,(r-.25)/.27)
    : shoulder * max(0.,(1.-r)/.48);
  float alpha = glow * tint.a;
  color = vec4(tint.rgb * alpha,alpha);
}`;

interface Scene {
  particles: { x: number; y: number; z: number; phase: number; size: number; color: number }[];
  stars: { x: number; y: number; depth: number; flare: number; dust: boolean; color: number }[];
  palette: string[];
  markPalette: string[];
  space: boolean;
  starSpeed: number;
  backdropOpacity: number;
  compactMarkSize: number;
}

export function createParticleRenderer(gl: WebGL2RenderingContext, scene: Scene) {
  const program = gl.createProgram();
  if (!program) return;
  for (const [type, source] of [[gl.VERTEX_SHADER, vertex], [gl.FRAGMENT_SHADER, fragment]] as const) {
    const shader = gl.createShader(type);
    if (!shader) {
      gl.deleteProgram(program);
      return;
    }
    gl.shaderSource(shader, source);
    gl.compileShader(shader);
    gl.attachShader(program, shader);
    gl.deleteShader(shader);
  }
  gl.linkProgram(program);
  if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
    console.warn('Particle program unavailable', gl.getProgramInfoLog(program));
    gl.deleteProgram(program);
    return;
  }
  const buffer = gl.createBuffer();
  if (!buffer) {
    gl.deleteProgram(program);
    return;
  }
  const data = new Float32Array((scene.stars.length + scene.particles.length) * 6);
  let offset = 0;
  for (const p of scene.stars) {
    data.set([p.x,p.y,p.depth,p.flare,Number(p.dust),p.color], offset);
    offset += 6;
  }
  for (const p of scene.particles) {
    data.set([p.x,p.y,p.z,p.phase,p.size,p.color], offset);
    offset += 6;
  }
  gl.useProgram(program);
  gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
  gl.bufferData(gl.ARRAY_BUFFER, data, gl.STATIC_DRAW);
  for (const index of [0,1]) {
    gl.enableVertexAttribArray(index);
    gl.vertexAttribPointer(index, 3, gl.FLOAT, false, 24, index * 12);
  }
  gl.enable(gl.BLEND);
  gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
  const uniform = (name: string) => gl.getUniformLocation(program, name);
  gl.uniform1i(uniform('space'), Number(scene.space));
  gl.uniform1f(uniform('speed'), scene.starSpeed);
  gl.uniform1f(uniform('opacity'), scene.backdropOpacity);
  gl.uniform1f(uniform('markSize'), scene.compactMarkSize);
  const clock = uniform('time');
  const backdrop = uniform('backdrop');
  const palette = uniform('palette[0]');
  const rgb = (colors: string[]) => new Float32Array(colors.join(',').split(',').map(channel => Number(channel) / 255));
  const stars = rgb(scene.palette);
  const mark = rgb(scene.markPalette);
  return {
    resize(bounds: {width: number; height: number; centerX: number; centerY: number; scale: number; small: boolean}) {
      gl.viewport(0, 0, gl.drawingBufferWidth, gl.drawingBufferHeight);
      gl.uniform2f(uniform('bounds'), bounds.width, bounds.height);
      gl.uniform2f(uniform('center'), bounds.centerX, bounds.centerY);
      gl.uniform1f(uniform('scale'), bounds.scale);
      gl.uniform1f(uniform('density'), gl.drawingBufferWidth / bounds.width);
      gl.uniform1i(uniform('small'), Number(bounds.small));
    },
    draw(time: number, starCount: number, particleCount: number) {
      gl.clear(gl.COLOR_BUFFER_BIT);
      gl.uniform1f(clock, time);
      gl.uniform1i(backdrop, 1);
      gl.uniform3fv(palette, stars);
      gl.drawArrays(gl.POINTS, 0, starCount);
      gl.uniform1i(backdrop, 0);
      gl.uniform3fv(palette, mark);
      gl.drawArrays(gl.POINTS, scene.stars.length, particleCount);
    },
    destroy() {
      gl.deleteBuffer(buffer);
      gl.useProgram(null);
      gl.deleteProgram(program);
    },
  };
}
