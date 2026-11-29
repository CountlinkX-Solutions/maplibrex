/**
 * Hand-written stand-in for the WebGL context MapLibre's painter draws with,
 * the one a custom layer is given in `onAdd(map, gl)`, `render(gl, ...)` and
 * `onRemove(map, gl)`. Each FakeMap has one (`map.gl`).
 *
 * It models what the custom layer hook touches, without a GPU:
 *
 * - shaders compile and programs link whatever their source; a program's
 *   active attributes and uniforms are the `attribute` (or `in`) and
 *   `uniform` declarations of the shaders attached to it, in source order;
 * - the uniform values set on a program are kept on it (`valuesOf`), and so
 *   is the number of draws made with it (`drawsOf`);
 * - deleted shaders, programs and buffers are marked (`isDeleted`), not
 *   freed;
 * - once the context is lost (`loseContext()`; MapLibre's `Map.remove()`
 *   loses it), `isContextLost()` is true and, as WebGL specifies, every call
 *   does nothing: `create*` return null, getters return null.
 *
 * Every call, lost context or not, is listed by name in `calls`, so a test
 * can tell what reached the context and when.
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

  /** Its active attributes: those its vertex shader declares. */
  get attributes(): string[] {
    return declared(this.shaders.filter((shader) => shader.type === VERTEX_SHADER), 'attribute|in');
  }

  /** Its active uniforms: those its shaders declare. */
  get uniforms(): string[] {
    return declared(this.shaders, 'uniform');
  }
}

export class FakeBuffer {
  deleted = false;
  data?: ArrayBufferView;
}

interface FakeUniformLocation {
  program: FakeProgram;
  name: string;
}

export class FakeWebGL {
  readonly VERTEX_SHADER = VERTEX_SHADER;
  readonly FRAGMENT_SHADER = 0x8b30;
  readonly COMPILE_STATUS = 0x8b81;
  readonly LINK_STATUS = 0x8b82;
  readonly ACTIVE_ATTRIBUTES = 0x8b89;
  readonly ACTIVE_UNIFORMS = 0x8b86;
  readonly CURRENT_PROGRAM = 0x8b8d;
  readonly VERTEX_ARRAY_BINDING = 0x85b5;
  readonly ARRAY_BUFFER = 0x8892;
  readonly STATIC_DRAW = 0x88e4;
  readonly FLOAT = 0x1406;
  readonly POINTS = 0x0000;
  readonly BLEND = 0x0be2;
  readonly SRC_ALPHA = 0x0302;
  readonly ONE_MINUS_SRC_ALPHA = 0x0303;

  /** Every call made on the context, by name, in order. */
  calls: string[] = [];
  /** Every program created, in order. */
  programs: FakeProgram[] = [];
  /** Every buffer created, in order. */
  buffers: FakeBuffer[] = [];

  private lost = false;
  private current: FakeProgram | null = null;
  private blending = false;
  private vertexArray: object | null = null;
  private bound: FakeBuffer | null = null;

  /** Test-only: lose the context, as MapLibre's `Map.remove()` does through `WEBGL_lose_context`. */
  loseContext(): void {
    this.lost = true;
  }

  /** Test-only: the uniform values set on `program`, by name. */
  valuesOf(program: FakeProgram): Record<string, unknown> {
    return program.values;
  }

  /** Test-only: how many draws were made with `program`. */
  drawsOf(program: FakeProgram): number {
    return program.draws;
  }

  /** Test-only: whether `object`, a shader, program or buffer, was deleted. */
  isDeleted(object: FakeShader | FakeProgram | FakeBuffer): boolean {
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

  isContextLost(): boolean {
    this.calls.push('isContextLost');
    return this.lost;
  }

  /** Note the call; whether it does anything, the context being live. */
  private call(name: string): boolean {
    this.calls.push(name);
    return !this.lost;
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

  bindBuffer(_target: number, buffer: FakeBuffer | null): void {
    if (this.call('bindBuffer')) this.bound = buffer;
  }

  bufferData(_target: number, data: ArrayBufferView, _usage: number): void {
    if (this.call('bufferData') && this.bound) this.bound.data = data;
  }

  deleteBuffer(buffer: FakeBuffer | null): void {
    if (this.call('deleteBuffer') && buffer) buffer.deleted = true;
  }

  getParameter(pname: number): unknown {
    if (!this.call('getParameter')) return null;
    switch (pname) {
      case this.CURRENT_PROGRAM:
        return this.current;
      case this.VERTEX_ARRAY_BINDING:
        return this.vertexArray;
      default:
        return null;
    }
  }

  isEnabled(capability: number): boolean {
    if (!this.call('isEnabled')) return false;
    return capability === this.BLEND && this.blending;
  }

  enable(capability: number): void {
    if (this.call('enable') && capability === this.BLEND) this.blending = true;
  }

  disable(capability: number): void {
    if (this.call('disable') && capability === this.BLEND) this.blending = false;
  }

  blendFunc(_source: number, _destination: number): void {
    this.call('blendFunc');
  }

  bindVertexArray(vertexArray: object | null): void {
    if (this.call('bindVertexArray')) this.vertexArray = vertexArray;
  }

  enableVertexAttribArray(_index: number): void {
    this.call('enableVertexAttribArray');
  }

  disableVertexAttribArray(_index: number): void {
    this.call('disableVertexAttribArray');
  }

  vertexAttribPointer(_index: number, _size: number, _type: number, _normalized: boolean, _stride: number, _offset: number): void {
    this.call('vertexAttribPointer');
  }

  private setUniform(name: string, location: FakeUniformLocation | null, value: unknown): void {
    if (!this.call(name) || !location) return;
    location.program.values[location.name] = ArrayBuffer.isView(value) || Array.isArray(value) ? Array.from(value as ArrayLike<number>) : value;
  }

  uniform1f(location: FakeUniformLocation | null, value: number): void {
    this.setUniform('uniform1f', location, value);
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

  drawArrays(_mode: number, _first: number, _count: number): void {
    if (this.call('drawArrays') && this.current) this.current.draws += 1;
  }
}
