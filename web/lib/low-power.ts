/**
 * Whether this browser draws without hardware acceleration: no WebGL, or WebGL done in software (SwiftShader,
 * llvmpipe, Microsoft's basic renderer). There, the glass's backdrop filters and the moving wallpaper are drawn by
 * the CPU on every frame, and a page that scrolls at 40 frames a second without them drops to about 10 with them
 * (measured). Such a browser gets tinted glass without filters and a still wallpaper: <html class="low-power">,
 * set by GlassLens. Asked once, and remembered.
 */
let known: boolean | null = null;

export function lowPower(): boolean {
  if (known !== null) return known;
  try {
    const gl = document.createElement("canvas").getContext("webgl");
    if (!gl) return (known = true);
    const info = gl.getExtension("WEBGL_debug_renderer_info");
    const renderer = info ? String(gl.getParameter(info.UNMASKED_RENDERER_WEBGL)) : "";
    known = /swiftshader|llvmpipe|softpipe|software|basic render/i.test(renderer);
    gl.getExtension("WEBGL_lose_context")?.loseContext(); // give the context back at once
  } catch {
    known = true;
  }
  return known;
}
