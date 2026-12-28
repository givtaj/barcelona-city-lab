/** The only scene capabilities optional experiences receive. No renderer or UI types. */
export type GeoPosition = {
  longitude: number;
  latitude: number;
  height: number;
};

export type OverlayMarker = GeoPosition & {
  id: string;
  color: string;
  size: number;
  label?: string;
};

export type OverlayPath = {
  id: string;
  positions: readonly GeoPosition[];
  color: string;
  width: number;
};

export interface OverlayLayer {
  setMarkers(markers: readonly OverlayMarker[]): void;
  setPaths(paths: readonly OverlayPath[]): void;
  dispose(): void;
}

/** Metres in the Blender model's east, north, up frame. */
export type ModelPoint = { x: number; y: number; z: number };
export type ModelRay = { origin: ModelPoint; direction: ModelPoint };
export type ModelPart = {
  center: ModelPoint;
  size: ModelPoint;
  color: string;
  shape?: 'box' | 'ellipsoid';
  yaw?: number;
};
/** Parts share a transform. Yaw is in radians counterclockwise from east. */
export type ModelGroup = {
  id: string;
  center: ModelPoint;
  yaw: number;
  parts: readonly ModelPart[];
  scale?: ModelPoint;
};
export type ModelInput =
  | { type: 'down' | 'move' | 'up' | 'tap'; ray: ModelRay }
  | { type: 'cancel' | 'leave' }
  | { type: 'key'; key: string; shift: boolean; ray: ModelRay };
export type InputResponse = 'grab' | 'grabbing' | 'crosshair' | undefined;

/** A flat vector drawing in local metres. The renderer owns the texture. */
export interface SurfaceBrush {
  fillStyle: string | object;
  beginPath(): void;
  moveTo(x: number, y: number): void;
  lineTo(x: number, y: number): void;
  closePath(): void;
  ellipse(
    x: number,
    y: number,
    a: number,
    b: number,
    rotation: number,
    from: number,
    to: number,
  ): void;
  fill(rule?: 'evenodd' | 'nonzero'): void;
}
export type ModelSurface = {
  center: ModelPoint;
  yaw: number;
  size: number;
  opacity: number;
  paint(brush: SurfaceBrush): void;
};
export type ModelLabel =
  | { position: ModelPoint; text: string }
  | { position: ModelPoint; dot: string; size: number; maxDistance?: number };
export interface ModelLayer {
  setGroups(groups: readonly ModelGroup[]): void;
  setSurface(surface: ModelSurface | undefined): void;
  watchView(handler: (center: ModelRay) => void): void;
  setLabels(labels: readonly ModelLabel[]): void;
  /** Respond on pointer down to own that gesture. Otherwise the city handles it. */
  setInput(handler: (event: ModelInput) => InputResponse): void;
  focusInput(): void;
  dispose(): void;
}

export interface ExperienceContext {
  /** Run immediately for a loaded city, or once the 3D scene becomes available. */
  onSceneReady(callback: () => void): void;
  createLayer(): OverlayLayer;
  createModelLayer(): ModelLayer;
  /** Seconds since the previous frame, capped after background-tab pauses. */
  onFrame(callback: (deltaSeconds: number) => void): () => void;
}

export interface ExperienceInstance {
  /** Optional feature-specific API consumed only by its own panel. */
  controls?: unknown;
  dispose(): void;
}

export interface ExperienceModule {
  /** Mount is synchronous; the manager owns partial resources if it throws. */
  mount(context: ExperienceContext): ExperienceInstance;
}

export type ExperienceDefinition = {
  id: string;
  title: string;
  description: string;
  load(signal: AbortSignal): Promise<ExperienceModule>;
};

export type ExperienceState = {
  id: string;
  status: 'off' | 'loading' | 'on' | 'error';
  message?: string;
  controls?: unknown;
};

/** Implemented by the renderer adapter; injected in lifecycle tests. */
export interface ExperienceServices {
  createLayer(): OverlayLayer;
  createModelLayer(): ModelLayer;
  requestFrame(callback: (timestamp: number) => void): number;
  cancelFrame(handle: number): void;
}
