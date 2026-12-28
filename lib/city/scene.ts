import {
  Viewer,
  Axis,
  Ion,
  Model,
  Cartesian2,
  Cartesian3,
  Matrix4,
  BoundingSphere,
  DirectionalLight,
  HeadingPitchRange,
  Math as CesiumMath,
  Transforms,
  Color,
  Credit,
} from 'cesium';
import { type Neighborhood } from './neighborhoods';
import { CityOverlays } from './overlays';
import type { ExperienceServices, ModelPoint } from '../experiences/types';

export type ModelStatus = {
  state: 'loading' | 'missing' | 'ready' | 'error';
  message: string;
};
export type CameraPreset = {
  longitude: number;
  latitude: number;
  height: number;
  heading: number;
  pitch: number;
  range: number;
};
export type WaterfrontView = 'waterfront' | 'close';
type ModelManifest = {
  origin: [number, number];
  model: string;
  description: string;
  cameraPresets?: Partial<Record<WaterfrontView, CameraPreset>>;
};

const defaultPresets: Record<WaterfrontView, CameraPreset> = {
  waterfront: {
    longitude: 2.1874,
    latitude: 41.3787,
    height: 12,
    heading: 332,
    pitch: -42,
    range: 1550,
  },
  close: {
    longitude: 2.1877,
    latitude: 41.379,
    height: 16,
    heading: 332,
    pitch: -26,
    range: 540,
  },
};

function validPreset(value: CameraPreset | undefined): value is CameraPreset {
  return Boolean(
    value &&
    [
      value.longitude,
      value.latitude,
      value.height,
      value.heading,
      value.pitch,
      value.range,
    ].every(Number.isFinite) &&
    Math.abs(value.longitude) <= 180 &&
    Math.abs(value.latitude) <= 90 &&
    value.height >= 0 &&
    value.pitch < 0 &&
    value.pitch >= -90 &&
    value.range >= 20,
  );
}

export class CityScene {
  private readonly viewer: Viewer;
  private readonly overlays: CityOverlays;
  get experienceServices(): ExperienceServices {
    return this.overlays;
  }
  private model?: Model;
  private disposed = false;
  private attempt = 0;
  private fetchController?: AbortController;
  private cameraTarget?: Cartesian3;
  private cameraPresets = { ...defaultPresets };
  constructor(
    container: HTMLElement,
    private onStatus: (status: ModelStatus) => void,
  ) {
    Ion.defaultAccessToken = '';
    this.viewer = new Viewer(container, {
      baseLayer: false,
      globe: false,
      skyBox: false,
      skyAtmosphere: false,
      animation: false,
      timeline: false,
      baseLayerPicker: false,
      geocoder: false,
      homeButton: false,
      sceneModePicker: false,
      navigationHelpButton: false,
      fullscreenButton: false,
      infoBox: false,
      selectionIndicator: false,
      scene3DOnly: true,
      // City-scale flat surfaces exhibit shadow acne in this renderer.
      // Directional and diffuse lighting preserve clean, readable geometry.
      shadows: false,
      requestRenderMode: true,
      maximumRenderTimeChange: Infinity,
    });
    this.overlays = new CityOverlays(this.viewer);
    const { scene } = this.viewer;
    scene.backgroundColor = Color.fromCssColorString('#b6ced2');
    if (scene.sun) scene.sun.show = false;
    if (scene.moon) scene.moon.show = false;
    scene.postProcessStages.fxaa.enabled = true;
    scene.screenSpaceCameraController.minimumZoomDistance = 8;
    scene.screenSpaceCameraController.maximumZoomDistance = 15000;
    scene.screenSpaceCameraController.maximumMovementRatio = 0.05;
    scene.screenSpaceCameraController.inertiaZoom = 0.6;
    scene.renderError.addEventListener(() => {
      if (!this.disposed)
        this.onStatus({
          state: 'error',
          message: 'The 3D renderer stopped. Reload the viewer to try again.',
        });
    });
    this.viewer.resolutionScale = Math.min(window.devicePixelRatio || 1, 1.5);
    this.viewer.clock.shouldAnimate = false;
    const canvas = this.viewer.canvas;
    canvas.tabIndex = 0;
    canvas.setAttribute('role', 'application');
    canvas.setAttribute(
      'aria-label',
      'Interactive 3D viewport; arrow keys orbit, plus and minus zoom',
    );
    canvas.addEventListener('keydown', this.onKeyDown);
    canvas.addEventListener('pointerdown', this.focusCanvas);
    this.flyToPreset('waterfront', false);
    void this.loadModel();
  }
  async loadModel() {
    if (this.disposed) return;
    const attempt = ++this.attempt;
    this.fetchController?.abort();
    this.fetchController = new AbortController();
    this.onStatus({
      state: 'loading',
      message:
        'Loading the Blender environment. The first load may take a moment.',
    });
    try {
      const response = await fetch('./models/barcelona/manifest.json', {
        cache: 'no-store',
        signal: this.fetchController.signal,
      });
      if (!response.ok) {
        if (response.status !== 404) throw new Error('Manifest unavailable');
        if (!this.disposed && attempt === this.attempt)
          this.onStatus({
            state: 'missing',
            message: 'The Blender export is not available in this build yet.',
          });
        return;
      }
      const metadata = (await response.json()) as ModelManifest;
      if (
        !Array.isArray(metadata.origin) ||
        metadata.origin.length !== 2 ||
        !metadata.origin.every(Number.isFinite) ||
        Math.abs(metadata.origin[0]) > 180 ||
        Math.abs(metadata.origin[1]) > 90 ||
        typeof metadata.model !== 'string' ||
        !metadata.model ||
        typeof metadata.description !== 'string'
      )
        throw new Error('Invalid model manifest');
      if (this.disposed || attempt !== this.attempt) return;
      for (const name of ['waterfront', 'close'] as const) {
        const preset = metadata.cameraPresets?.[name];
        this.cameraPresets[name] = validPreset(preset)
          ? preset
          : defaultPresets[name];
      }
      const modelMatrix = Transforms.eastNorthUpToFixedFrame(
        Cartesian3.fromDegrees(metadata.origin[0], metadata.origin[1], 0),
      );
      this.overlays.setModelFrame(modelMatrix);
      // Fixed Mediterranean daylight; the scene is an authored environment,
      // so lighting must not depend on the user's current time of day.
      const lightDirection = Matrix4.multiplyByPointAsVector(
        modelMatrix,
        new Cartesian3(0.54, 0.27, -0.8),
        new Cartesian3(),
      );
      this.viewer.scene.light = new DirectionalLight({
        direction: Cartesian3.normalize(lightDirection, lightDirection),
        color: Color.fromCssColorString('#fff1d9'),
        intensity: 1.8,
      });
      this.flyToPreset('waterfront', false);
      const next = await Model.fromGltfAsync({
        // The Blender manifest records a path from the app's public folder.
        url: new URL(metadata.model.replace(/^\/+/, ''), document.baseURI).href,
        modelMatrix,
        // Blender exports local east/north/up as glTF X/-Z/Y. Only undo
        // that Y-up conversion; Cesium's default forward rotation moves the city.
        upAxis: Axis.Y,
        forwardAxis: Axis.X,
        allowPicking: false,
        enableShowOutline: false,
        credit: new Credit(
          '<a href="https://www.openstreetmap.org/copyright">© OpenStreetMap contributors</a> · <a href="https://openmaptiles.org/">© OpenMapTiles</a> · <a href="https://openfreemap.org/">OpenFreeMap</a>',
          true,
        ),
        showCreditsOnScreen: true,
      });
      if (this.disposed || attempt !== this.attempt) {
        next.destroy();
        return;
      }
      next.imageBasedLighting.imageBasedLightingFactor = new Cartesian2(
        0.9,
        0.15,
      );
      // This standalone model has no globe/sky cubemap to provide ambient
      // light. A constant diffuse sky term keeps shaded facades legible.
      next.imageBasedLighting.sphericalHarmonicCoefficients = [
        new Cartesian3(0.35, 0.4, 0.45),
        ...Array.from({ length: 8 }, () => new Cartesian3()),
      ];
      if (this.model) this.viewer.scene.primitives.remove(this.model);
      this.model = next;
      const markReady = () => {
        if (!this.disposed && attempt === this.attempt)
          this.onStatus({ state: 'ready', message: metadata.description });
      };
      next.readyEvent.addEventListener(markReady);
      next.errorEvent.addEventListener(() => {
        if (!this.disposed && attempt === this.attempt)
          this.onStatus({
            state: 'error',
            message:
              'The model could not render. Reload the viewer to try again.',
          });
      });
      this.viewer.scene.primitives.add(next);
      if (next.ready) markReady();
      this.viewer.scene.requestRender();
    } catch {
      if (!this.disposed && attempt === this.attempt)
        this.onStatus({
          state: 'error',
          message:
            'The Blender environment could not load. Reload the viewer to try again.',
        });
    }
  }
  private flyToCamera(preset: CameraPreset, animate: boolean) {
    this.focus(
      Cartesian3.fromDegrees(preset.longitude, preset.latitude, preset.height),
      preset,
      animate,
    );
  }
  flyToModel(
    point: ModelPoint,
    heading: number,
    pitch: number,
    range: number,
    animate = true,
  ) {
    if (!this.model?.ready) return;
    const target = Matrix4.multiplyByPoint(
      this.model.modelMatrix,
      new Cartesian3(point.x, point.y, point.z),
      new Cartesian3(),
    );
    const { clientWidth, clientHeight } = this.viewer.canvas;
    const aspect = clientWidth / Math.max(1, clientHeight);
    const fit = Math.max(1, 1 / Math.max(0.1, aspect), aspect / 2.15);
    this.focus(target, { heading, pitch, range: range * fit }, animate);
  }
  private focus(
    target: Cartesian3,
    preset: Pick<CameraPreset, 'heading' | 'pitch' | 'range'>,
    animate: boolean,
  ) {
    this.viewer.camera.cancelFlight();
    this.cameraTarget = target;
    this.viewer.camera.flyToBoundingSphere(new BoundingSphere(target, 1), {
      duration:
        animate &&
        !window.matchMedia('(prefers-reduced-motion: reduce)').matches
          ? 1.4
          : 0,
      offset: new HeadingPitchRange(
        CesiumMath.toRadians(preset.heading),
        CesiumMath.toRadians(preset.pitch),
        preset.range,
      ),
    });
    this.viewer.scene.requestRender();
  }
  flyToPreset(name: WaterfrontView, animate = true) {
    this.flyToCamera(this.cameraPresets[name], animate);
  }
  flyTo(n: Neighborhood, animate = true) {
    this.flyToCamera(
      {
        longitude: n.longitude,
        latitude: n.latitude,
        height: 15,
        heading: n.heading,
        pitch: -38,
        range: n.range,
      },
      animate,
    );
  }
  zoom(closer: boolean) {
    this.viewer.camera.cancelFlight();
    const distance = Math.max(
      3,
      this.viewer.camera.positionCartographic.height * 0.2,
    );
    if (closer) this.viewer.camera.zoomIn(distance);
    else this.viewer.camera.zoomOut(distance);
    this.viewer.scene.requestRender();
  }
  orbit(horizontal: number, vertical: number) {
    if (!this.cameraTarget) return;
    const camera = this.viewer.camera;
    camera.cancelFlight();
    camera.lookAtTransform(
      Transforms.eastNorthUpToFixedFrame(this.cameraTarget),
    );
    if (horizontal) camera.rotateRight(horizontal);
    if (vertical) camera.rotateUp(vertical);
    camera.lookAtTransform(Matrix4.IDENTITY);
    this.viewer.scene.requestRender();
  }
  private focusCanvas = () => this.viewer.canvas.focus();
  private onKeyDown = (event: KeyboardEvent) => {
    if (!this.model?.ready || event.altKey || event.metaKey || event.ctrlKey)
      return;
    const directions: Record<string, [number, number]> = {
      ArrowLeft: [-0.15, 0],
      ArrowRight: [0.15, 0],
      ArrowUp: [0, 0.1],
      ArrowDown: [0, -0.1],
    };
    const direction = directions[event.key];
    if (direction) {
      event.preventDefault();
      this.orbit(...direction);
    } else if (['+', '=', '-'].includes(event.key)) {
      event.preventDefault();
      this.zoom(event.key !== '-');
    }
  };
  north() {
    this.viewer.camera.cancelFlight();
    this.viewer.camera.flyTo({
      destination: this.viewer.camera.positionWC.clone(),
      orientation: { heading: 0, pitch: this.viewer.camera.pitch, roll: 0 },
      duration: window.matchMedia('(prefers-reduced-motion: reduce)').matches
        ? 0
        : 0.5,
    });
    this.viewer.scene.requestRender();
  }
  destroy() {
    this.disposed = true;
    this.attempt++;
    this.fetchController?.abort();
    this.overlays.dispose();
    if (!this.viewer.isDestroyed()) {
      this.viewer.canvas.removeEventListener('keydown', this.onKeyDown);
      this.viewer.canvas.removeEventListener('pointerdown', this.focusCanvas);
      this.viewer.destroy();
    }
  }
}
