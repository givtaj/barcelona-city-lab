import {
  BoxGeometry,
  Cartesian2,
  Cartesian3,
  Color,
  ColorGeometryInstanceAttribute,
  GeometryInstance,
  DistanceDisplayCondition,
  EllipsoidGeometry,
  HorizontalOrigin,
  LabelCollection,
  Matrix3,
  Matrix4,
  PerInstanceColorAppearance,
  PointPrimitiveCollection,
  Primitive,
  PrimitiveCollection,
  type Viewer,
} from 'cesium';
import type {
  ModelPart,
  ModelGroup,
  ModelInput,
  ModelLabel,
  ModelLayer,
  ModelPoint,
  ModelRay,
  ModelSurface,
  InputResponse,
} from '../experiences/types';
import { CitySurface } from './model-surface';

const vector = ({ x, y, z }: ModelPoint) => new Cartesian3(x, y, z);

function transform(part: ModelPart) {
  return Matrix4.fromRotationTranslation(
    Matrix3.fromRotationZ(part.yaw ?? 0),
    vector(part.center),
  );
}

function createPrimitive(parts: readonly ModelPart[]) {
  let translucent = false;
  const vertexFormat = PerInstanceColorAppearance.VERTEX_FORMAT;
  const geometryInstances = parts.map((part) => {
    const tint = Color.fromCssColorString(part.color);
    if (tint.alpha < 1) translucent = true;
    const dimensions = vector(part.size);
    return new GeometryInstance({
      geometry:
        part.shape === 'ellipsoid'
          ? new EllipsoidGeometry({
              radii: Cartesian3.multiplyByScalar(dimensions, 0.5, dimensions),
              stackPartitions: 6,
              slicePartitions: 8,
              vertexFormat,
            })
          : BoxGeometry.fromDimensions({ dimensions, vertexFormat }),
      // Cesium folds a single instance transform into its primitive on
      // initialisation. Apply that offset in the dynamic pose instead.
      modelMatrix: parts.length === 1 ? Matrix4.IDENTITY : transform(part),
      attributes: { color: ColorGeometryInstanceAttribute.fromColor(tint) },
    });
  });
  return new Primitive({
    geometryInstances,
    appearance: new PerInstanceColorAppearance({
      translucent,
      flat: translucent,
      closed: true,
    }),
    asynchronous: false,
    allowPicking: false,
    compressVertices: false,
  });
}

/** A scoped collection in the same Cartesian frame as the GLB. */
export class CityModelLayer implements ModelLayer {
  private root = new PrimitiveCollection();
  private labels = new LabelCollection();
  private dots = new PointPrimitiveCollection();
  private items = new Map<
    string,
    { parts: readonly ModelPart[]; shape: string; primitive: Primitive }
  >();
  private inverse: Matrix4;
  private listeners = new AbortController();
  private captured?: number;
  private tap?: { id: number; x: number; y: number };
  private surface?: CitySurface;
  private stopView?: () => void;
  private handler?: (event: ModelInput) => InputResponse;
  private originalCursor: string;

  constructor(
    private viewer: Viewer,
    private frame: Matrix4,
    private onDispose: () => void,
  ) {
    this.inverse = Matrix4.inverseTransformation(frame, new Matrix4());
    this.originalCursor = viewer.canvas.style.cursor;
    this.root.add(this.labels);
    this.root.add(this.dots);
    viewer.scene.primitives.add(this.root);
  }

  setLabels(labels: readonly ModelLabel[]) {
    if (this.listeners.signal.aborted) return;
    this.labels.removeAll();
    this.dots.removeAll();
    for (const label of labels) {
      const position = Matrix4.multiplyByPoint(
        this.frame,
        vector(label.position),
        new Cartesian3(),
      );
      if ('dot' in label) {
        this.dots.add({
          position,
          pixelSize: label.size,
          color: Color.fromCssColorString(label.dot),
          outlineColor: Color.WHITE,
          outlineWidth: label.size > 10 ? 3 : 1.5,
          disableDepthTestDistance: Number.POSITIVE_INFINITY,
          distanceDisplayCondition: new DistanceDisplayCondition(
            0,
            label.maxDistance ?? 320,
          ),
        });
        continue;
      }
      this.labels.add({
        text: label.text,
        position,
        font: 'bold 13px sans-serif',
        pixelOffset: new Cartesian2(0, 7),
        horizontalOrigin: HorizontalOrigin.CENTER,
        showBackground: true,
        backgroundColor: Color.fromCssColorString('#16313be6'),
        disableDepthTestDistance: Number.POSITIVE_INFINITY,
        backgroundPadding: new Cartesian2(7, 5),
        distanceDisplayCondition: new DistanceDisplayCondition(0, 155),
      });
    }
    this.viewer.scene.requestRender();
  }

  setSurface(surface: ModelSurface | undefined) {
    if (this.listeners.signal.aborted) return;
    if (surface)
      this.surface ??= new CitySurface(this.viewer, this.frame, this.root);
    this.surface?.set(surface);
  }

  watchView(handler: (center: ModelRay) => void) {
    if (this.listeners.signal.aborted) return;
    this.stopView?.();
    const canvas = this.viewer.canvas;
    const update = () => {
      const ray = this.ray(canvas.clientWidth / 2, canvas.clientHeight / 2);
      if (ray) handler(ray);
    };
    this.stopView = this.viewer.scene.postRender.addEventListener(update);
    update();
  }

  setGroups(groups: readonly ModelGroup[]) {
    if (this.listeners.signal.aborted) return;
    const remaining = new Set(this.items.keys());
    for (const { id, center, yaw, scale, parts } of groups) {
      if (!parts.length) continue;
      remaining.delete(id);
      // Batch each rigid object once. Moving, rotating or stretching it
      // changes just the matrix, including during scrubbing and drags.
      let item = this.items.get(id);
      const shape = item?.parts === parts ? item.shape : JSON.stringify(parts);
      if (!item || item.shape !== shape) {
        if (item) this.root.remove(item.primitive);
        const primitive = createPrimitive(parts);
        this.root.add(primitive);
        item = { parts, shape, primitive };
        this.items.set(id, item);
      }
      const pose = Matrix4.fromRotationTranslation(
        Matrix3.fromRotationZ(yaw),
        vector(center),
      );
      if (scale) Matrix4.multiplyByScale(pose, vector(scale), pose);
      if (parts.length === 1) Matrix4.multiply(pose, transform(parts[0]), pose);
      Matrix4.multiply(this.frame, pose, item.primitive.modelMatrix);
    }
    for (const key of remaining) {
      this.root.remove(this.items.get(key)!.primitive);
      this.items.delete(key);
    }
    this.viewer.scene.requestRender();
  }

  private ray(x: number, y: number): ModelRay | undefined {
    const ray = this.viewer.camera.getPickRay(new Cartesian2(x, y));
    if (!ray) return;
    return {
      origin: Matrix4.multiplyByPoint(
        this.inverse,
        ray.origin,
        new Cartesian3(),
      ),
      direction: Matrix4.multiplyByPointAsVector(
        this.inverse,
        ray.direction,
        new Cartesian3(),
      ),
    };
  }

  setInput(handler: (event: ModelInput) => InputResponse) {
    if (this.listeners.signal.aborted) return;
    this.handler = handler;
    const canvas = this.viewer.canvas;
    const options = { capture: true, signal: this.listeners.signal };
    for (const type of ['pointerdown', 'pointermove', 'pointerup'] as const)
      canvas.addEventListener(type, this.onPointer, options);
    canvas.addEventListener('pointercancel', this.cancel, options);
    canvas.addEventListener('lostpointercapture', this.cancel, options);
    canvas.addEventListener('pointerleave', this.leave, options);
    canvas.addEventListener('keydown', this.key, options);
  }

  focusInput() {
    if (!this.listeners.signal.aborted)
      this.viewer.canvas.focus({ preventScroll: true });
  }

  private onPointer = (event: PointerEvent) => {
    const owns = this.captured === event.pointerId;
    // Let ordinary camera drags and pinch gestures pass through. A tap is
    // reported only after a primary click that no tool captured or moved.
    if (
      this.tap &&
      (event.pointerId !== this.tap.id ||
        Math.hypot(event.clientX - this.tap.x, event.clientY - this.tap.y) > 5)
    )
      this.tap = undefined;
    const tapped =
      event.type === 'pointerup' && this.tap?.id === event.pointerId;
    if (event.type === 'pointerup' || event.type === 'pointerdown')
      this.tap = undefined;
    if (this.captured !== undefined && !owns) {
      // Do not hand half of a multi-touch gesture to the camera.
      event.stopImmediatePropagation();
      return;
    }
    if (
      !owns &&
      (!event.isPrimary ||
        (event.type === 'pointerdown'
          ? event.button !== 0 || event.ctrlKey || event.shiftKey
          : (event.type === 'pointerup' && !tapped) || event.buttons !== 0))
    )
      return;
    const canvas = this.viewer.canvas;
    const rect = canvas.getBoundingClientRect();
    const ray = this.ray(event.clientX - rect.left, event.clientY - rect.top);
    if (!ray) return;
    const type =
      event.type === 'pointerdown'
        ? 'down'
        : event.type === 'pointerup'
          ? tapped
            ? 'tap'
            : 'up'
          : 'move';
    const response = this.handler?.({ type, ray });
    if (this.listeners.signal.aborted) return;
    canvas.style.cursor = response ?? this.originalCursor;
    if (!owns && !(type === 'down' && response)) {
      if (type === 'down')
        this.tap = { id: event.pointerId, x: event.clientX, y: event.clientY };
      return;
    }
    event.preventDefault();
    event.stopImmediatePropagation();
    if (type === 'down') {
      this.focusInput();
      this.captured = event.pointerId;
      canvas.setPointerCapture(event.pointerId);
    } else if (type === 'up') this.release();
  };

  private release() {
    const id = this.captured;
    this.captured = undefined;
    if (id !== undefined && this.viewer.canvas.hasPointerCapture(id))
      this.viewer.canvas.releasePointerCapture(id);
  }

  private cancel = (event: PointerEvent) => {
    if (event.type === 'pointercancel') this.tap = undefined;
    if (event.pointerId !== this.captured) return;
    this.release();
    this.viewer.canvas.style.cursor = this.originalCursor;
    this.handler?.({ type: 'cancel' });
  };

  private leave = () => {
    if (this.captured !== undefined) return;
    this.viewer.canvas.style.cursor = this.originalCursor;
    this.handler?.({ type: 'leave' });
  };

  private key = (event: KeyboardEvent) => {
    if (event.ctrlKey || event.metaKey || event.altKey) return;
    const canvas = this.viewer.canvas;
    const ray = this.ray(canvas.clientWidth / 2, canvas.clientHeight / 2);
    if (
      ray &&
      this.handler?.({
        type: 'key',
        key: event.key,
        shift: event.shiftKey,
        ray,
      })
    ) {
      event.preventDefault();
      event.stopImmediatePropagation();
      if (event.key === 'Escape') {
        this.release();
        canvas.style.cursor = this.originalCursor;
      }
    }
  };

  dispose() {
    if (this.listeners.signal.aborted) return;
    this.listeners.abort();
    this.stopView?.();
    this.surface?.dispose();
    this.surface = undefined;
    this.tap = undefined;
    this.handler = undefined;
    if (!this.viewer.isDestroyed()) {
      this.release();
      this.viewer.canvas.style.cursor = this.originalCursor;
      this.viewer.scene.primitives.remove(this.root);
      this.viewer.scene.requestRender();
    }
    this.items.clear();
    this.onDispose();
  }
}
