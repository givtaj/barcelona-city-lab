import {
  Cartesian3,
  GeometryInstance,
  Material,
  MaterialAppearance,
  Matrix3,
  Matrix4,
  PlaneGeometry,
  Primitive,
  type PrimitiveCollection,
  type Viewer,
} from 'cesium';
import type { ModelSurface } from '../experiences/types';

// Two reusable canvases let Cesium detect a changed image without relying
// on renderer internals. Paint only the latest change before each frame.
function drawing() {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 1024;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Surface drawing unavailable');
  return ctx;
}

export class CitySurface {
  private buffers = [drawing(), drawing()];
  private next = 0;
  private material = new Material({
    fabric: {
      type: 'CitySurface',
      uniforms: { sheet: Material.DefaultImageId, opacity: 1 },
      source: `
        czm_material czm_getMaterial(czm_materialInput inputData) {
          czm_material material = czm_getDefaultMaterial(inputData);
          vec2 uv = inputData.st;
          vec4 ink = texture(sheet, uv);
          vec2 edge = min(uv, 1.0 - uv);
          material.diffuse = czm_gammaCorrect(ink.rgb);
          material.alpha = textureSize(sheet, 0).x > 1
            ? opacity * ink.a * smoothstep(0.0, 0.1, min(edge.x, edge.y)) : 0.0;
          return material;
        }`,
    },
    translucent: true,
  });
  private plane: Primitive;
  private pending?: ModelSurface;
  private needsFrame = false;
  private unsubscribe: (() => void)[];

  constructor(
    private viewer: Viewer,
    private frame: Matrix4,
    root: PrimitiveCollection,
  ) {
    const support = MaterialAppearance.MaterialSupport.TEXTURED;
    this.plane = root.add(
      new Primitive({
        geometryInstances: new GeometryInstance({
          geometry: new PlaneGeometry({ vertexFormat: support.vertexFormat }),
        }),
        appearance: new MaterialAppearance({
          material: this.material,
          materialSupport: support,
          flat: true,
          translucent: true,
        }),
        asynchronous: false,
        compressVertices: false,
        allowPicking: false,
        show: false,
      }),
    );
    this.unsubscribe = [
      viewer.scene.preRender.addEventListener(() => this.update()),
      viewer.scene.postRender.addEventListener(() => {
        // Material queues canvas uploads for the next update in request-render mode.
        if (this.needsFrame) {
          this.needsFrame = false;
          viewer.scene.requestRender();
        }
      }),
    ];
  }

  set(surface: ModelSurface | undefined) {
    this.pending = surface;
    if (!surface) this.plane.show = false;
    this.viewer.scene.requestRender();
  }

  private update() {
    const pending = this.pending;
    if (!pending) return;
    this.pending = undefined;
    const { size, center, yaw } = pending;
    const context = this.buffers[this.next];
    this.next = 1 - this.next;
    const width = context.canvas.width;
    context.resetTransform();
    context.clearRect(0, 0, width, width);
    context.setTransform(
      width / size,
      0,
      0,
      -width / size,
      width / 2,
      width / 2,
    );
    pending.paint(context);
    const pose = Matrix4.fromRotationTranslation(
      Matrix3.fromRotationZ(yaw),
      new Cartesian3(center.x, center.y, center.z),
    );
    Matrix4.multiplyByScale(pose, new Cartesian3(size, size, 1), pose);
    Matrix4.multiply(this.frame, pose, this.plane.modelMatrix);
    this.material.uniforms.sheet = context.canvas;
    this.material.uniforms.opacity = pending.opacity;
    this.plane.show = true;
    this.needsFrame = true;
  }

  dispose() {
    for (const remove of this.unsubscribe) remove();
    this.pending = undefined;
    this.material.destroy();
    for (const buffer of this.buffers) buffer.canvas.width = 0;
  }
}
