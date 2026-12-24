// Finishes visualizer export frames on the GPU: draws the lyrics over the visualizer, converts
// to NV12 (the layout video encoders use), and reads back several frames at a time.

const VERTEX_SHADER = `#version 300 es
void main() {
  gl_Position = vec4(gl_VertexID == 1 ? 3.0 : -1.0, gl_VertexID == 2 ? 3.0 : -1.0, 0.0, 1.0);
}`;

// Row 0 is the top of the picture in every texture and in the bytes read back.
const COMPOSE_SHADER = `#version 300 es
precision highp float;
uniform sampler2D background;
uniform sampler2D lyrics;
uniform vec2 size;
uniform float brightness;
out vec4 color;
void main() {
  vec4 text = texelFetch(lyrics, ivec2(gl_FragCoord.xy), 0);
  vec3 base = texture(background, gl_FragCoord.xy / size).rgb * brightness;
  color = vec4(base * (1.0 - text.a) + text.rgb, 1.0);
}`;

// Each output pixel carries four bytes: four luma samples, or two chroma pairs below them.
const NV12_SHADER = `#version 300 es
precision highp float;
uniform sampler2D picture;
uniform ivec2 size;
out vec4 bytes;
const vec3 LUMA = vec3(0.2126, 0.7152, 0.0722);
float luma(ivec2 at) {
  return (16.0 + 219.0 * dot(texelFetch(picture, at, 0).rgb, LUMA)) / 255.0;
}
vec2 chroma(ivec2 at) {
  vec3 rgb = (texelFetch(picture, at, 0).rgb + texelFetch(picture, at + ivec2(1, 0), 0).rgb
    + texelFetch(picture, at + ivec2(0, 1), 0).rgb + texelFetch(picture, at + ivec2(1, 1), 0).rgb) / 4.0;
  float y = dot(rgb, LUMA);
  return (128.0 + 224.0 * vec2((rgb.b - y) / 1.8556, (rgb.r - y) / 1.5748)) / 255.0;
}
void main() {
  ivec2 at = ivec2(gl_FragCoord.xy);
  int x = at.x * 4;
  if (at.y < size.y) {
    bytes = vec4(luma(ivec2(x, at.y)), luma(ivec2(x + 1, at.y)), luma(ivec2(x + 2, at.y)), luma(ivec2(x + 3, at.y)));
  } else {
    int y = (at.y - size.y) * 2;
    bytes = vec4(chroma(ivec2(x, y)), chroma(ivec2(x + 2, y)));
  }
}`;

export const getNv12FrameBytes = (width, height) => (width * height * 3) / 2;

/** @param {{ width: number, height: number }} options - Width divisible by 4, height by 2. */
export function createLyricVideoFrameReader({ width, height }) {
  const gl = new OffscreenCanvas(1, 1).getContext('webgl2', { antialias: false });
  if (!gl) throw new Error('Visualizer export requires WebGL2. Enable hardware acceleration and try again.');
  const frameBytes = getNv12FrameBytes(width, height);

  const createProgram = (fragmentSource) => {
    const program = gl.createProgram();
    for (const [type, source] of [[gl.VERTEX_SHADER, VERTEX_SHADER], [gl.FRAGMENT_SHADER, fragmentSource]]) {
      const shader = gl.createShader(type);
      gl.shaderSource(shader, source);
      gl.compileShader(shader);
      gl.attachShader(program, shader);
    }
    gl.linkProgram(program);
    if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
      throw new Error(`Visualizer export could not start: ${gl.getProgramInfoLog(program) || 'shader error'}`);
    }
    return program;
  };
  const createTexture = (filter) => {
    const texture = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, texture);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, filter);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, filter);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    return texture;
  };
  const createTarget = (targetWidth, targetHeight) => {
    const texture = createTexture(gl.NEAREST);
    gl.texStorage2D(gl.TEXTURE_2D, 1, gl.RGBA8, targetWidth, targetHeight);
    const framebuffer = gl.createFramebuffer();
    gl.bindFramebuffer(gl.FRAMEBUFFER, framebuffer);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, texture, 0);
    return { texture, framebuffer };
  };

  const background = createTexture(gl.LINEAR);
  const lyrics = createTexture(gl.NEAREST);
  const picture = createTarget(width, height);
  const packed = createTarget(width / 4, (height * 3) / 2);
  const compose = createProgram(COMPOSE_SHADER);
  const convert = createProgram(NV12_SHADER);
  const brightnessLocation = gl.getUniformLocation(compose, 'brightness');
  const pixelBuffers = [];

  gl.useProgram(compose);
  gl.uniform1i(gl.getUniformLocation(compose, 'background'), 0);
  gl.uniform1i(gl.getUniformLocation(compose, 'lyrics'), 1);
  gl.uniform2f(gl.getUniformLocation(compose, 'size'), width, height);
  gl.useProgram(convert);
  gl.uniform1i(gl.getUniformLocation(convert, 'picture'), 0);
  gl.uniform2i(gl.getUniformLocation(convert, 'size'), width, height);

  const drawTo = (target, targetWidth, targetHeight) => {
    gl.bindFramebuffer(gl.FRAMEBUFFER, target.framebuffer);
    gl.viewport(0, 0, targetWidth, targetHeight);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
  };

  return {
    /** @param {ImageBitmap} bitmap - Lyrics on a transparent background, at the export size. */
    setLyrics(bitmap) {
      gl.activeTexture(gl.TEXTURE1);
      gl.bindTexture(gl.TEXTURE_2D, lyrics);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, bitmap);
    },

    /** Draw a finished frame and queue it to be read as the given frame of the batch. */
    queueFrame(index, canvas, { brightness = 1 } = {}) {
      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, background);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, canvas);
      gl.useProgram(compose);
      gl.uniform1f(brightnessLocation, brightness);
      drawTo(picture, width, height);

      gl.bindTexture(gl.TEXTURE_2D, picture.texture);
      gl.useProgram(convert);
      drawTo(packed, width / 4, (height * 3) / 2);

      if (!pixelBuffers[index]) {
        pixelBuffers[index] = gl.createBuffer();
        gl.bindBuffer(gl.PIXEL_PACK_BUFFER, pixelBuffers[index]);
        gl.bufferData(gl.PIXEL_PACK_BUFFER, frameBytes, gl.STREAM_READ);
      }
      gl.bindBuffer(gl.PIXEL_PACK_BUFFER, pixelBuffers[index]);
      gl.readPixels(0, 0, width / 4, (height * 3) / 2, gl.RGBA, gl.UNSIGNED_BYTE, 0);
      gl.bindBuffer(gl.PIXEL_PACK_BUFFER, null);
    },

    /** The first `count` queued frames, one after another. */
    async readFrames(count) {
      const fence = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0);
      gl.flush();
      for (;;) {
        const status = gl.clientWaitSync(fence, 0, 0);
        if (gl.isContextLost() || status === gl.WAIT_FAILED) throw new Error('The graphics device stopped responding during the export.');
        if (status !== gl.TIMEOUT_EXPIRED) break;
        await new Promise((resolve) => { setTimeout(resolve, 0); });
      }
      gl.deleteSync(fence);
      const bytes = new Uint8Array(frameBytes * count);
      for (let index = 0; index < count; index += 1) {
        gl.bindBuffer(gl.PIXEL_PACK_BUFFER, pixelBuffers[index]);
        gl.getBufferSubData(gl.PIXEL_PACK_BUFFER, 0, bytes, index * frameBytes, frameBytes);
      }
      gl.bindBuffer(gl.PIXEL_PACK_BUFFER, null);
      return bytes;
    },

    dispose() {
      gl.getExtension('WEBGL_lose_context')?.loseContext();
    },
  };
}
