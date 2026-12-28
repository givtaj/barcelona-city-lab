import {
  Cartesian2,
  Cartesian3,
  Color,
  LabelCollection,
  type Matrix4,
  PointPrimitiveCollection,
  PolylineCollection,
  PrimitiveCollection,
  Material,
  VerticalOrigin,
  type Label,
  type PointPrimitive,
  type Polyline,
  type Viewer,
} from 'cesium';
import type {
  ExperienceServices,
  GeoPosition,
  ModelLayer,
  OverlayLayer,
  OverlayMarker,
  OverlayPath,
} from '../experiences/types';
import { CityModelLayer } from './model-layer';

function position(value: GeoPosition): Cartesian3 {
  return Cartesian3.fromDegrees(value.longitude, value.latitude, value.height);
}

/** Only these owned collections are ever removed; the base GLB is separate. */
class CesiumOverlayLayer implements OverlayLayer {
  private root = new PrimitiveCollection();
  private points = this.root.add(
    new PointPrimitiveCollection(),
  ) as PointPrimitiveCollection;
  private labels = this.root.add(new LabelCollection()) as LabelCollection;
  private lines = this.root.add(new PolylineCollection()) as PolylineCollection;
  private markers = new Map<string, { point: PointPrimitive; label: Label }>();
  private paths = new Map<string, Polyline>();
  private viewer: Viewer;
  private onDispose: () => void;
  private disposed = false;

  constructor(viewer: Viewer, onDispose: () => void) {
    this.viewer = viewer;
    this.onDispose = onDispose;
    viewer.scene.primitives.add(this.root);
  }

  setMarkers(markers: readonly OverlayMarker[]) {
    if (this.disposed) return;
    const remaining = new Set(this.markers.keys());
    for (const marker of markers) {
      remaining.delete(marker.id);
      let pair = this.markers.get(marker.id);
      if (!pair) {
        pair = {
          point: this.points.add({
            outlineColor: Color.WHITE,
            outlineWidth: 1.5,
            // These are map symbols, not physical boat geometry.
            disableDepthTestDistance: Number.POSITIVE_INFINITY,
          }),
          label: this.labels.add({
            position: position(marker),
            font: '12px sans-serif',
            showBackground: true,
            backgroundColor: Color.fromCssColorString('#122734dd'),
            pixelOffset: new Cartesian2(0, -18),
            verticalOrigin: VerticalOrigin.BOTTOM,
            disableDepthTestDistance: Number.POSITIVE_INFINITY,
          }),
        };
        this.markers.set(marker.id, pair);
      }
      pair.point.position = position(marker);
      pair.point.color = Color.fromCssColorString(marker.color);
      pair.point.pixelSize = marker.size;
      pair.label.position = pair.point.position;
      pair.label.text = marker.label ?? '';
      pair.label.show = Boolean(marker.label);
    }
    for (const id of remaining) {
      const pair = this.markers.get(id)!;
      this.points.remove(pair.point);
      this.labels.remove(pair.label);
      this.markers.delete(id);
    }
    this.viewer.scene.requestRender();
  }

  setPaths(paths: readonly OverlayPath[]) {
    if (this.disposed) return;
    const remaining = new Set(this.paths.keys());
    for (const path of paths) {
      remaining.delete(path.id);
      let line = this.paths.get(path.id);
      if (!line) {
        line = this.lines.add();
        this.paths.set(path.id, line);
      }
      line.positions = path.positions.map(position);
      line.width = path.width;
      line.material = Material.fromType('Color', {
        color: Color.fromCssColorString(path.color),
      });
    }
    for (const id of remaining) {
      this.lines.remove(this.paths.get(id)!);
      this.paths.delete(id);
    }
    this.viewer.scene.requestRender();
  }

  dispose() {
    if (this.disposed) return;
    this.disposed = true;
    if (!this.viewer.isDestroyed()) {
      this.viewer.scene.primitives.remove(this.root);
      this.viewer.scene.requestRender();
    }
    this.markers.clear();
    this.paths.clear();
    this.onDispose();
  }
}

/** Renderer implementation, deliberately ignorant of individual experiences. */
export class CityOverlays implements ExperienceServices {
  private viewer: Viewer;
  private layers = new Set<OverlayLayer | ModelLayer>();
  private frame?: Matrix4;
  private frames = new Set<number>();
  private disposed = false;

  constructor(viewer: Viewer) {
    this.viewer = viewer;
  }

  setModelFrame(frame: Matrix4) {
    this.frame = frame;
  }

  createModelLayer(): ModelLayer {
    if (this.disposed || !this.frame) throw new Error('City model unavailable');
    const layer = new CityModelLayer(this.viewer, this.frame, () =>
      this.layers.delete(layer),
    );
    this.layers.add(layer);
    return layer;
  }

  createLayer(): OverlayLayer {
    if (this.disposed) throw new Error('City viewer is disposed');
    const layer = new CesiumOverlayLayer(this.viewer, () =>
      this.layers.delete(layer),
    );
    this.layers.add(layer);
    return layer;
  }

  requestFrame(callback: (timestamp: number) => void): number {
    if (this.disposed) throw new Error('City viewer is disposed');
    const handle = window.requestAnimationFrame((timestamp) => {
      this.frames.delete(handle);
      if (!this.disposed) callback(timestamp);
    });
    this.frames.add(handle);
    return handle;
  }

  cancelFrame(handle: number) {
    window.cancelAnimationFrame(handle);
    this.frames.delete(handle);
  }

  dispose() {
    if (this.disposed) return;
    this.disposed = true;
    for (const handle of this.frames) window.cancelAnimationFrame(handle);
    this.frames.clear();
    for (const layer of this.layers) layer.dispose();
  }
}
