/**
 * Hand-written stand-in for the WebGL 2 context MapLibre's painter draws
 * with, the one a custom layer is given in `onAdd(map, gl)`,
 * `prerender(gl, ...)`, `render(gl, ...)` and `onRemove(map, gl)`. Each
 * FakeMap has one (`map.gl`).
 *
 * It models what the custom and flow layer hooks touch, without a GPU:
 *
 * - shaders compile and programs link whatever their source; a program's
 *   active attributes and uniforms are the `attribute` (or `in`) and
 *   `uniform` declarations of the shaders attached to it, in source order;
 *   the varyings given to `transformFeedbackVaryings` before the link are
 *   kept on it (`varyings`);
 * - the uniform values set on a program are kept on it (`valuesOf`), and so
 *   is the number of draws made with it (`drawsOf`);
 * - buffers keep the size or data given to `bufferData`, textures the size
 *   and pixels given to `texImage2D` and their parameters, framebuffers the
 *   texture attached to them, vertex arrays the buffer each attribute reads;
 *   `copyBufferSubData` is listed in `copies`;
 * - every draw is listed in `draws`, with the program, the framebuffer
 *   drawn into (null for the map's own), the vertex array, the texture on
 *   unit 0, whether transform feedback was active and into which buffer,
 *   whether the rasterizer discarded the result, and whether the depth test
 *   was on;
 * - deleted objects are marked (`isDeleted`), not freed; `live*()` list the
 *   ones not deleted;
 * - once the context is lost (`loseContext()`; MapLibre's `Map.remove()`
 *   loses it), `isContextLost()` is true and, as WebGL specifies, every call
 *   does nothing: `create*` return null, getters return null.
 *
 * Every call, lost context or not, is listed by name in `calls`, so a test
 * can tell what reached the context and when. `webgl1()` makes a context
 * with no WebGL 2 functions, as a WebGL 1 context has none.
 */

export class FakeShader {
  source = '';
  deleted = false;
  constructor(readonly type: number) {}
}

const VERTEX_SHADER = 0x8b31;

/**
 * The names `shaders` declare with one of `keywords`, in source order, once
 * each: `uniform mat4 u_matrix;` and `uniform highp float u_size;` declare
 * `u_matrix` and `u_size`.
 */
function declared(shaders: FakeShader[], keywords: string): string[] {
  const pattern = new RegExp(`\\b(?:${keywords})\\s+(?:\\w+\\s+)?\\w+\\s+(\\w+)\\s*;`, 'g');
  const names: string[] = [];
  for (const shader of shaders) {
    for (const [, name] of shader.source.matchAll(pattern)) {
      if (!names.includes(name)) names.push(name);
    }
  }
  return names;
}

export class FakeProgram {
  shaders: FakeShader[] = [];
  deleted = false;
  /** The uniform values set on the program, by name. */
  values: Record<string, unknown> = {};
  draws = 0;
  /** The varyings `transformFeedbackVaryings` gave it, if any. */
  varyings?: string[];

  /** Its active attributes: those its vertex shader declares. */
  get attributes(): string[] {
    return declared(this.shaders.filter((shader) => shader.type === VERTEX_SHADER), 'attribute|in');
  }

  /** Its active uniforms: those its shaders declare. */
  get uniforms(): string[] {
    return declared(this.shaders, 'uniform');
  }

  /** The source of its shader of `type`. */
  source(type: number): string {
    return this.shaders.find((shader) => shader.type === type)?.source ?? '';
  }
}

export class FakeBuffer {
  deleted = false;
  data?: ArrayBufferView;
  /** Its size in bytes, from the data or the size given to `bufferData`. */
  size = 0;
}

export class FakeTexture {
  deleted = false;
  width = 0;
  height = 0;
  /** The pixels last given to `texImage2D`, or null for a texture given none. */
  pixels: ArrayBufferView | null = null;
  /** How many times `texImage2D` filled it. */
  uploads = 0;
  /** The parameters set with `texParameteri`, by name. */
  parameters: Record<number, number> = {};
}

export class FakeFramebuffer {
  deleted = false;
  /** The texture attached as its colour attachment. */
  color: FakeTexture | null = null;
}

export class FakeVertexArray {
  deleted = false;
  /** The buffer each enabled attribute location reads. */
  attributes = new Map<number, FakeBuffer | null>();
}

export class FakeTransformFeedback {
  deleted = false;
}

/** A draw call as the context saw it. */
export interface FakeDraw {
  program: FakeProgram | null;
  mode: number;
  count: number;
  /** The framebuffer drawn into: null for the map's own. */
  framebuffer: FakeFramebuffer | null;
  vertexArray: FakeVertexArray | null;
  /** The texture bound to unit 0. */
  texture: FakeTexture | null;
  /** The buffer transform feedback wrote into, when it was active. */
  feedback: FakeBuffer | null;
  /** RASTERIZER_DISCARD was on: the draw wrote no pixel. */
  discarded: boolean;
  /** DEPTH_TEST was on: the map's depth buffer could hide what the draw wrote. */
  depthTest: boolean;
}

interface FakeUniformLocation {
  program: FakeProgram;
  name: string;
}

type Deletable = FakeShader | FakeProgram | FakeBuffer | FakeTexture | FakeFramebuffer | FakeVertexArray | FakeTransformFeedback;

export class FakeWebGL {
  readonly VERTEX_SHADER = VERTEX_SHADER;
  readonly FRAGMENT_SHADER = 0x8b30;
  readonly COMPILE_STATUS = 0x8b81;
  readonly LINK_STATUS = 0x8b82;
  readonly ACTIVE_ATTRIBUTES = 0x8b89;
  readonly ACTIVE_UNIFORMS = 0x8b86;
  readonly CURRENT_PROGRAM = 0x8b8d;
  readonly VERTEX_ARRAY_BINDING = 0x85b5;
  readonly FRAMEBUFFER_BINDING = 0x8ca6;
  readonly MAX_TEXTURE_SIZE = 0x0d33;
  readonly ARRAY_BUFFER = 0x8892;
  readonly COPY_READ_BUFFER = 0x8f36;
  readonly COPY_WRITE_BUFFER = 0x8f37;
  readonly TRANSFORM_FEEDBACK_BUFFER = 0x8c8e;
  readonly TRANSFORM_FEEDBACK = 0x8e22;
  readonly INTERLEAVED_ATTRIBS = 0x8c8c;
  readonly STATIC_DRAW = 0x88e4;
  readonly DYNAMIC_COPY = 0x88ea;
  readonly FLOAT = 0x1406;
  readonly UNSIGNED_BYTE = 0x1401;
  readonly POINTS = 0x0000;
  readonly TRIANGLES = 0x0004;
  readonly BLEND = 0x0be2;
  readonly DEPTH_TEST = 0x0b71;
  readonly STENCIL_TEST = 0x0b90;
  readonly SCISSOR_TEST = 0x0c11;
  readonly CULL_FACE = 0x0b44;
  readonly RASTERIZER_DISCARD = 0x8c89;
  readonly ZERO = 0;
  readonly ONE = 1;
  readonly SRC_ALPHA = 0x0302;
  readonly ONE_MINUS_SRC_ALPHA = 0x0303;
  readonly COLOR_BUFFER_BIT = 0x4000;
  readonly TEXTURE_2D = 0x0de1;
  readonly TEXTURE0 = 0x84c0;
  readonly TEXTURE_MIN_FILTER = 0x2801;
  readonly TEXTURE_MAG_FILTER = 0x2800;
  readonly TEXTURE_WRAP_S = 0x2802;
  readonly TEXTURE_WRAP_T = 0x2803;
  readonly NEAREST = 0x2600;
  readonly LINEAR = 0x2601;
  readonly REPEAT = 0x2901;
  readonly CLAMP_TO_EDGE = 0x812f;
  readonly RGBA = 0x1908;
  readonly RGBA8 = 0x8058;
  readonly FRAMEBUFFER = 0x8d40;
  readonly COLOR_ATTACHMENT0 = 0x8ce0;
  readonly FRAMEBUFFER_COMPLETE = 0x8cd5;
  readonly NO_ERROR = 0;

  /** The size of the map's drawing buffer, in pixels; a test may change it, as a resize does. */
  drawingBufferWidth = 1024;
  drawingBufferHeight = 512;

  /** Every call made on the context, by name, in order. */
  calls: string[] = [];
  /** Every program created, in order. */
  programs: FakeProgram[] = [];
  /** Every buffer created, in order. */
  buffers: FakeBuffer[] = [];
  textures: FakeTexture[] = [];
  framebuffers: FakeFramebuffer[] = [];
  vertexArrays: FakeVertexArray[] = [];
  transformFeedbacks: FakeTransformFeedback[] = [];
  /** Every draw, in order. */
  draws: FakeDraw[] = [];
  /** Every `copyBufferSubData`, in order. */
  copies: { from: FakeBuffer | null; to: FakeBuffer | null; size: number }[] = [];
  /** The viewport last set. */
  viewportSize: [number, number, number, number] = [0, 0, 1024, 512];

  private lost = false;
  private current: FakeProgram | null = null;
  private enabled = new Set<number>();
  private vertexArray: FakeVertexArray | null = null;
  private framebuffer: FakeFramebuffer | null = null;
  private feedback: FakeTransformFeedback | null = null;
  private feedbackBuffer: FakeBuffer | null = null;
  private feedbackActive = false;
  private activeUnit = 0;
  private units = new Map<number, FakeTexture | null>();
  private boundBuffers = new Map<number, FakeBuffer | null>();

  /** Test-only: lose the context, as MapLibre's `Map.remove()` does through `WEBGL_lose_context`. */
  loseContext(): void {
    this.lost = true;
  }

  /** Test-only: make this context a WebGL 1 one, which has none of WebGL 2's functions. */
  webgl1(): this {
    for (const name of ['createVertexArray', 'createTransformFeedback', 'transformFeedbackVaryings', 'bindBufferBase']) {
      Object.defineProperty(this, name, { value: undefined });
    }
    return this;
  }

  /** Test-only: the uniform values set on `program`, by name. */
  valuesOf(program: FakeProgram): Record<string, unknown> {
    return program.values;
  }

  /** Test-only: how many draws were made with `program`. */
  drawsOf(program: FakeProgram): number {
    return program.draws;
  }

  /** Test-only: whether `object` was deleted. */
  isDeleted(object: Deletable): boolean {
    return object.deleted;
  }

  /** Test-only: the programs created and not deleted. */
  livePrograms(): FakeProgram[] {
    return this.programs.filter((program) => !program.deleted);
  }

  /** Test-only: the buffers created and not deleted. */
  liveBuffers(): FakeBuffer[] {
    return this.buffers.filter((buffer) => !buffer.deleted);
  }

  liveTextures(): FakeTexture[] {
    return this.textures.filter((texture) => !texture.deleted);
  }

  liveFramebuffers(): FakeFramebuffer[] {
    return this.framebuffers.filter((framebuffer) => !framebuffer.deleted);
  }

  liveVertexArrays(): FakeVertexArray[] {
    return this.vertexArrays.filter((array) => !array.deleted);
  }

  liveTransformFeedbacks(): FakeTransformFeedback[] {
    return this.transformFeedbacks.filter((feedback) => !feedback.deleted);
  }

  /** Test-only: the GL state a custom layer may leave behind, to check it leaves none of its own bound. */
  bindings(): Record<string, unknown> {
    return {
      framebuffer: this.framebuffer,
      vertexArray: this.vertexArray,
      transformFeedback: this.feedback,
      feedbackActive: this.feedbackActive,
      rasterizerDiscard: this.enabled.has(this.RASTERIZER_DISCARD)
    };
  }

  isContextLost(): boolean {
    this.calls.push('isContextLost');
    return this.lost;
  }

  /** Note the call; whether it does anything, the context being live. */
  private call(name: string): boolean {
    this.calls.push(name);
    return !this.lost;
  }

  getExtension(_name: string): null {
    this.call('getExtension');
    return null;
  }

  getError(): number {
    this.call('getError');
    return this.NO_ERROR;
  }

  createShader(type: number): FakeShader | null {
    return this.call('createShader') ? new FakeShader(type) : null;
  }

  shaderSource(shader: FakeShader, source: string): void {
    if (this.call('shaderSource')) shader.source = source;
  }

  compileShader(_shader: FakeShader): void {
    this.call('compileShader');
  }

  getShaderParameter(_shader: FakeShader, pname: number): boolean | null {
    if (!this.call('getShaderParameter')) return null;
    return pname === this.COMPILE_STATUS ? true : null;
  }

  getShaderInfoLog(_shader: FakeShader): string | null {
    return this.call('getShaderInfoLog') ? '' : null;
  }

  deleteShader(shader: FakeShader | null): void {
    if (this.call('deleteShader') && shader) shader.deleted = true;
  }

  createProgram(): FakeProgram | null {
    if (!this.call('createProgram')) return null;
    const program = new FakeProgram();
    this.programs.push(program);
    return program;
  }

  attachShader(program: FakeProgram, shader: FakeShader): void {
    if (this.call('attachShader')) program.shaders.push(shader);
  }

  transformFeedbackVaryings(program: FakeProgram, varyings: string[], _mode: number): void {
    if (this.call('transformFeedbackVaryings')) program.varyings = [...varyings];
  }

  linkProgram(_program: FakeProgram): void {
    this.call('linkProgram');
  }

  getProgramParameter(program: FakeProgram, pname: number): boolean | number | null {
    if (!this.call('getProgramParameter')) return null;
    switch (pname) {
      case this.LINK_STATUS:
        return true;
      case this.ACTIVE_ATTRIBUTES:
        return program.attributes.length;
      case this.ACTIVE_UNIFORMS:
        return program.uniforms.length;
      default:
        return null;
    }
  }

  getProgramInfoLog(_program: FakeProgram): string | null {
    return this.call('getProgramInfoLog') ? '' : null;
  }

  getActiveAttrib(program: FakeProgram, index: number): { name: string; size: number; type: number } | null {
    if (!this.call('getActiveAttrib')) return null;
    const name = program.attributes[index];
    return name === undefined ? null : { name, size: 1, type: this.FLOAT };
  }

  getAttribLocation(program: FakeProgram, name: string): number {
    if (!this.call('getAttribLocation')) return -1;
    return program.attributes.indexOf(name);
  }

  getActiveUniform(program: FakeProgram, index: number): { name: string; size: number; type: number } | null {
    if (!this.call('getActiveUniform')) return null;
    const name = program.uniforms[index];
    return name === undefined ? null : { name, size: 1, type: this.FLOAT };
  }

  getUniformLocation(program: FakeProgram, name: string): FakeUniformLocation | null {
    if (!this.call('getUniformLocation')) return null;
    return program.uniforms.includes(name) ? { program, name } : null;
  }

  deleteProgram(program: FakeProgram | null): void {
    if (this.call('deleteProgram') && program) program.deleted = true;
  }

  useProgram(program: FakeProgram | null): void {
    if (this.call('useProgram')) this.current = program;
  }

  createBuffer(): FakeBuffer | null {
    if (!this.call('createBuffer')) return null;
    const buffer = new FakeBuffer();
    this.buffers.push(buffer);
    return buffer;
  }

  bindBuffer(target: number, buffer: FakeBuffer | null): void {
    if (this.call('bindBuffer')) this.boundBuffers.set(target, buffer);
  }

  bufferData(target: number, dataOrSize: ArrayBufferView | number, _usage: number): void {
    const bound = this.boundBuffers.get(target);
    if (!this.call('bufferData') || !bound) return;
    if (typeof dataOrSize === 'number') {
      bound.data = new Uint8Array(dataOrSize);
      bound.size = dataOrSize;
    } else {
      bound.data = dataOrSize;
      bound.size = dataOrSize.byteLength;
    }
  }

  copyBufferSubData(readTarget: number, writeTarget: number, _readOffset: number, _writeOffset: number, size: number): void {
    if (this.call('copyBufferSubData')) {
      this.copies.push({ from: this.boundBuffers.get(readTarget) ?? null, to: this.boundBuffers.get(writeTarget) ?? null, size });
    }
  }

  deleteBuffer(buffer: FakeBuffer | null): void {
    if (this.call('deleteBuffer') && buffer) buffer.deleted = true;
  }

  createVertexArray(): FakeVertexArray | null {
    if (!this.call('createVertexArray')) return null;
    const array = new FakeVertexArray();
    this.vertexArrays.push(array);
    return array;
  }

  bindVertexArray(vertexArray: FakeVertexArray | null): void {
    if (this.call('bindVertexArray')) this.vertexArray = vertexArray;
  }

  deleteVertexArray(vertexArray: FakeVertexArray | null): void {
    if (this.call('deleteVertexArray') && vertexArray) vertexArray.deleted = true;
  }

  enableVertexAttribArray(_index: number): void {
    this.call('enableVertexAttribArray');
  }

  disableVertexAttribArray(_index: number): void {
    this.call('disableVertexAttribArray');
  }

  vertexAttribPointer(index: number, _size: number, _type: number, _normalized: boolean, _stride: number, _offset: number): void {
    if (this.call('vertexAttribPointer') && this.vertexArray) {
      this.vertexArray.attributes.set(index, this.boundBuffers.get(this.ARRAY_BUFFER) ?? null);
    }
  }

  createTransformFeedback(): FakeTransformFeedback | null {
    if (!this.call('createTransformFeedback')) return null;
    const feedback = new FakeTransformFeedback();
    this.transformFeedbacks.push(feedback);
    return feedback;
  }

  bindTransformFeedback(_target: number, feedback: FakeTransformFeedback | null): void {
    if (this.call('bindTransformFeedback')) this.feedback = feedback;
  }

  bindBufferBase(target: number, _index: number, buffer: FakeBuffer | null): void {
    if (!this.call('bindBufferBase')) return;
    this.boundBuffers.set(target, buffer);
    if (target === this.TRANSFORM_FEEDBACK_BUFFER) this.feedbackBuffer = buffer;
  }

  beginTransformFeedback(_mode: number): void {
    if (this.call('beginTransformFeedback')) this.feedbackActive = true;
  }

  endTransformFeedback(): void {
    if (this.call('endTransformFeedback')) this.feedbackActive = false;
  }

  deleteTransformFeedback(feedback: FakeTransformFeedback | null): void {
    if (this.call('deleteTransformFeedback') && feedback) feedback.deleted = true;
  }

  createTexture(): FakeTexture | null {
    if (!this.call('createTexture')) return null;
    const texture = new FakeTexture();
    this.textures.push(texture);
    return texture;
  }

  activeTexture(unit: number): void {
    if (this.call('activeTexture')) this.activeUnit = unit - this.TEXTURE0;
  }

  bindTexture(_target: number, texture: FakeTexture | null): void {
    if (this.call('bindTexture')) this.units.set(this.activeUnit, texture);
  }

  texParameteri(_target: number, name: number, value: number): void {
    const texture = this.units.get(this.activeUnit);
    if (this.call('texParameteri') && texture) texture.parameters[name] = value;
  }

  texImage2D(
    _target: number,
    _level: number,
    _internalFormat: number,
    width: number,
    height: number,
    _border: number,
    _format: number,
    _type: number,
    pixels: ArrayBufferView | null
  ): void {
    const texture = this.units.get(this.activeUnit);
    if (!this.call('texImage2D') || !texture) return;
    texture.width = width;
    texture.height = height;
    texture.pixels = pixels;
    texture.uploads += 1;
  }

  pixelStorei(_name: number, _value: number): void {
    this.call('pixelStorei');
  }

  deleteTexture(texture: FakeTexture | null): void {
    if (this.call('deleteTexture') && texture) texture.deleted = true;
  }

  createFramebuffer(): FakeFramebuffer | null {
    if (!this.call('createFramebuffer')) return null;
    const framebuffer = new FakeFramebuffer();
    this.framebuffers.push(framebuffer);
    return framebuffer;
  }

  bindFramebuffer(_target: number, framebuffer: FakeFramebuffer | null): void {
    if (this.call('bindFramebuffer')) this.framebuffer = framebuffer;
  }

  framebufferTexture2D(_target: number, _attachment: number, _textarget: number, texture: FakeTexture | null, _level: number): void {
    if (this.call('framebufferTexture2D') && this.framebuffer) this.framebuffer.color = texture;
  }

  checkFramebufferStatus(_target: number): number {
    return this.call('checkFramebufferStatus') ? this.FRAMEBUFFER_COMPLETE : 0;
  }

  deleteFramebuffer(framebuffer: FakeFramebuffer | null): void {
    if (this.call('deleteFramebuffer') && framebuffer) framebuffer.deleted = true;
  }

  viewport(x: number, y: number, width: number, height: number): void {
    if (this.call('viewport')) this.viewportSize = [x, y, width, height];
  }

  clearColor(_r: number, _g: number, _b: number, _a: number): void {
    this.call('clearColor');
  }

  clear(_mask: number): void {
    this.call('clear');
  }

  colorMask(_r: boolean, _g: boolean, _b: boolean, _a: boolean): void {
    this.call('colorMask');
  }

  getParameter(pname: number): unknown {
    if (!this.call('getParameter')) return null;
    switch (pname) {
      case this.CURRENT_PROGRAM:
        return this.current;
      case this.VERTEX_ARRAY_BINDING:
        return this.vertexArray;
      case this.FRAMEBUFFER_BINDING:
        return this.framebuffer;
      case this.MAX_TEXTURE_SIZE:
        return 4096;
      default:
        return null;
    }
  }

  isEnabled(capability: number): boolean {
    if (!this.call('isEnabled')) return false;
    return this.enabled.has(capability);
  }

  enable(capability: number): void {
    if (this.call('enable')) this.enabled.add(capability);
  }

  disable(capability: number): void {
    if (this.call('disable')) this.enabled.delete(capability);
  }

  blendFunc(_source: number, _destination: number): void {
    this.call('blendFunc');
  }

  blendFuncSeparate(_srcRGB: number, _dstRGB: number, _srcAlpha: number, _dstAlpha: number): void {
    this.call('blendFuncSeparate');
  }

  private setUniform(name: string, location: FakeUniformLocation | null, value: unknown): void {
    if (!this.call(name) || !location) return;
    location.program.values[location.name] = ArrayBuffer.isView(value) || Array.isArray(value) ? Array.from(value as ArrayLike<number>) : value;
  }

  uniform1f(location: FakeUniformLocation | null, value: number): void {
    this.setUniform('uniform1f', location, value);
  }

  uniform1i(location: FakeUniformLocation | null, value: number): void {
    this.setUniform('uniform1i', location, value);
  }

  uniform1ui(location: FakeUniformLocation | null, value: number): void {
    this.setUniform('uniform1ui', location, value);
  }

  uniform2f(location: FakeUniformLocation | null, x: number, y: number): void {
    this.setUniform('uniform2f', location, [x, y]);
  }

  uniform4f(location: FakeUniformLocation | null, x: number, y: number, z: number, w: number): void {
    this.setUniform('uniform4f', location, [x, y, z, w]);
  }

  uniform2fv(location: FakeUniformLocation | null, value: ArrayLike<number>): void {
    this.setUniform('uniform2fv', location, value);
  }

  uniform3fv(location: FakeUniformLocation | null, value: ArrayLike<number>): void {
    this.setUniform('uniform3fv', location, value);
  }

  uniform4fv(location: FakeUniformLocation | null, value: ArrayLike<number>): void {
    this.setUniform('uniform4fv', location, value);
  }

  uniformMatrix4fv(location: FakeUniformLocation | null, _transpose: boolean, value: ArrayLike<number>): void {
    this.setUniform('uniformMatrix4fv', location, value);
  }

  drawArrays(mode: number, _first: number, count: number): void {
    if (!this.call('drawArrays')) return;
    if (this.current) this.current.draws += 1;
    this.draws.push({
      program: this.current,
      mode,
      count,
      framebuffer: this.framebuffer,
      vertexArray: this.vertexArray,
      texture: this.units.get(0) ?? null,
      feedback: this.feedbackActive ? this.feedbackBuffer : null,
      discarded: this.enabled.has(this.RASTERIZER_DISCARD),
      depthTest: this.enabled.has(this.DEPTH_TEST)
    });
  }
}
