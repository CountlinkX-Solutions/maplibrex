/**
 * The GLSL ES 3.00 (WebGL 2) shaders of the flow layer (flow-renderer.ts)
 *
 * A particle's state is a `vec4`: its longitude and latitude, in degrees,
 * the speed of the flow where it is, in the field's units, and 1 when it is
 * somewhere with data, 0 otherwise. Its longitude is in the field's own
 * range (see seed.ts), wrapped around in a field that wraps around.
 *
 * - The update program moves every particle one step along the field, by
 *   transform feedback: it reads the states from one buffer and writes them
 *   into the other. A particle that left the seed region, that is somewhere
 *   without data, or whose time is up, starts again at a random place in the
 *   seed region.
 * - The draw program draws each particle as a round point, coloured by the
 *   speed through the ramp texture, where MapLibre's projection puts it: it
 *   is compiled with the projection's own prelude (`projectTile`), once per
 *   projection, so it draws on Mercator and on the globe.
 * - The fade program draws the trails of the last frame, faded, into the
 *   trails of this one; the composite program lays the trails on the map.
 *   Both draw one triangle that covers the screen and read the trails texel
 *   by texel.
 *
 * All colours are premultiplied by their alpha, as MapLibre blends.
 */

/** The attribute location of a particle's state in the update and draw programs. */
export const STATE_LOCATION = 0;

/** The varying the update program writes the new states to. */
export const STATE_VARYING = 'v_state';

/** The prelude of MapLibre's Mercator projection, for a MapLibre that gives none. */
export const MERCATOR_PRELUDE =
  'const float PI = 3.141592653589793;\nuniform mat4 u_projection_matrix;\n' +
  'vec4 projectTile(vec2 p) { return u_projection_matrix * vec4(p, 0.0, 1.0); }';

export const UPDATE_VERTEX = `#version 300 es
precision highp float;
precision highp int;
precision highp sampler2D;

layout(location = ${STATE_LOCATION}) in vec4 a_state;
out vec4 v_state;

uniform sampler2D u_field;
// west, south, east, north of the field image
uniform vec4 u_bounds;
// u and v at channel bytes 0 and 255
uniform vec2 u_u_range;
uniform vec2 u_v_range;
// the field spans 360 degrees of longitude
uniform bool u_wrap;
// where particles start: west, width (degrees), Mercator's y of its north and south edges
uniform vec4 u_seed;
// the map is drawn as a globe: particles start evenly over the sphere, not over Mercator's plane
uniform bool u_sphere;
// how far a particle moves this frame per unit of speed, in Mercator units
uniform float u_step;
// the chance a particle starts again elsewhere this frame
uniform float u_drop;
uniform uint u_frame;

const float PI = 3.141592653589793;
const float MAX_LATITUDE = 85.051129;

uint hash(uint x) {
  x ^= x >> 16u;
  x *= 0x7feb352du;
  x ^= x >> 15u;
  x *= 0x846ca68bu;
  x ^= x >> 16u;
  return x;
}

float random(uint seed) {
  return float(hash(seed)) / 4294967296.0;
}

// u, v and whether there is data at p (longitude, latitude)
vec3 flowAt(vec2 p) {
  float s = (p.x - u_bounds.x) / (u_bounds.z - u_bounds.x);
  float t = (u_bounds.w - p.y) / (u_bounds.w - u_bounds.y);
  if (t < 0.0 || t > 1.0 || (!u_wrap && (s < 0.0 || s > 1.0))) return vec3(0.0);
  vec4 texel = texture(u_field, vec2(s, t));
  return vec3(mix(u_u_range.x, u_u_range.y, texel.r), mix(u_v_range.x, u_v_range.y, texel.g), step(0.5, texel.a));
}

float mercatorY(float lat) {
  return 0.5 - log(tan(PI / 4.0 + radians(clamp(lat, -MAX_LATITUDE, MAX_LATITUDE)) / 2.0)) / (2.0 * PI);
}

float latitude(float y) {
  return degrees(atan(sinh(PI * (1.0 - 2.0 * y))));
}

float wrapped(float lng) {
  return u_wrap ? u_bounds.x + mod(lng - u_bounds.x, 360.0) : lng;
}

bool inSeed(vec2 p) {
  float east = u_wrap ? mod(p.x - u_seed.x, 360.0) : p.x - u_seed.x;
  if (east < 0.0 || east > u_seed.y || abs(p.y) > MAX_LATITUDE) return false;
  float y = mercatorY(p.y);
  return y >= u_seed.z && y <= u_seed.w;
}

void main() {
  uint seed = hash(uint(gl_VertexID) ^ hash(u_frame));
  vec2 p = a_state.xy;
  vec3 here = flowAt(p);
  // A step of u east and v north, both in Mercator units: the same on screen
  // in any direction, as Mercator keeps angles.
  vec2 next = p + vec2(here.x, here.y * cos(radians(p.y))) * (u_step * 360.0);
  next.x = wrapped(next.x);

  if (a_state.w < 0.5 || here.z < 0.5 || random(seed) < u_drop || !inSeed(next)) {
    float lng = u_seed.x + random(seed + 1u) * u_seed.y;
    float r = random(seed + 2u);
    float lat = u_sphere
      ? degrees(asin(mix(sin(radians(latitude(u_seed.z))), sin(radians(latitude(u_seed.w))), r)))
      : latitude(mix(u_seed.z, u_seed.w, r));
    next = vec2(wrapped(lng), lat);
  }

  vec3 there = flowAt(next);
  v_state = vec4(next, length(there.xy), there.z);
}
`;

export const UPDATE_FRAGMENT = `#version 300 es
precision highp float;
out vec4 fragColor;
void main() {
  fragColor = vec4(0.0);
}
`;

/** The draw program's vertex shader for a projection: its prelude and defines, as MapLibre gives them. */
export function drawVertex(prelude: string, define: string): string {
  return `#version 300 es
${prelude}
${define}
precision highp float;

layout(location = ${STATE_LOCATION}) in vec4 a_state;
// the point's size, in pixels of the drawing buffer
uniform float u_point_size;
// Mercator's x of the map's centre: particles go on the world copy nearest it
uniform float u_center_x;
// the speeds of the ramp's first and last stops
uniform vec2 u_speed_range;
out float v_ramp;

void main() {
  if (a_state.w < 0.5) {
    gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
    gl_PointSize = 0.0;
    v_ramp = 0.0;
    return;
  }
  float x = (a_state.x + 180.0) / 360.0;
  x += floor(u_center_x - x + 0.5);
  float y = 0.5 - log(tan(PI / 4.0 + radians(a_state.y) / 2.0)) / (2.0 * PI);
  gl_Position = projectTile(vec2(x, y));
  gl_PointSize = u_point_size;
  v_ramp = clamp((a_state.z - u_speed_range.x) / (u_speed_range.y - u_speed_range.x), 0.0, 1.0);
}
`;
}

export const DRAW_FRAGMENT = `#version 300 es
precision highp float;
precision highp sampler2D;

uniform sampler2D u_ramp;
uniform float u_point_size;
in float v_ramp;
out vec4 fragColor;

void main() {
  // Round, with an edge a pixel wide.
  float fromEdge = (1.0 - length(gl_PointCoord - 0.5) * 2.0) * u_point_size * 0.5;
  float coverage = clamp(fromEdge + 0.5, 0.0, 1.0);
  // The texel of the ramp at v_ramp: its 256 texels span the ramp's speeds.
  vec4 color = texture(u_ramp, vec2((v_ramp * 255.0 + 0.5) / 256.0, 0.5));
  float alpha = color.a * coverage;
  fragColor = vec4(color.rgb * alpha, alpha);
}
`;

export const SCREEN_VERTEX = `#version 300 es
void main() {
  // One triangle that covers the screen: (-1, -1), (3, -1), (-1, 3).
  vec2 corner = vec2(float((gl_VertexID << 1) & 2), float(gl_VertexID & 2));
  gl_Position = vec4(corner * 2.0 - 1.0, 0.0, 1.0);
}
`;

export const FADE_FRAGMENT = `#version 300 es
precision highp float;
precision highp sampler2D;

uniform sampler2D u_screen;
uniform float u_fade;
out vec4 fragColor;

void main() {
  vec4 color = texelFetch(u_screen, ivec2(gl_FragCoord.xy), 0);
  // Rounded down to the byte below, so that a faint trail fades out instead of staying.
  fragColor = floor(color * 255.0 * u_fade) / 255.0;
}
`;

export const COMPOSITE_FRAGMENT = `#version 300 es
precision highp float;
precision highp sampler2D;

uniform sampler2D u_screen;
uniform float u_opacity;
out vec4 fragColor;

void main() {
  fragColor = texelFetch(u_screen, ivec2(gl_FragCoord.xy), 0) * u_opacity;
}
`;
