export function createNodeOutline() {
  return new PIXI.Filter({
    glProgram: PIXI.GlProgram.from({
      vertex: PIXI.defaultFilterVert,
      fragment: `
        in vec2 vTextureCoord;
        out vec4 finalColor;
        uniform sampler2D uTexture;
        uniform highp vec4 uInputSize;
        uniform vec4 uInputClamp;

        void main() {
          vec4 pixel = texture(uTexture, vTextureCoord);
          float alpha = pixel.a;
          for (int i = 0; i < 8; i++) {
            float angle = float(i) * 0.78539816;
            vec2 offset = 2.0 * vec2(cos(angle), sin(angle)) * uInputSize.zw;
            vec2 uv = clamp(vTextureCoord + offset, uInputClamp.xy, uInputClamp.zw);
            alpha = max(alpha, texture(uTexture, uv).a);
          }
          finalColor = pixel + vec4(1.0, 0.82, 0.24, 1.0) * (alpha - pixel.a);
        }
      `,
    }),
    padding: 3,
  });
}
