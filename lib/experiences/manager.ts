import type {
  ExperienceContext,
  ExperienceDefinition,
  ExperienceInstance,
  ExperienceServices,
  ExperienceState,
  ModelLayer,
  OverlayLayer,
} from './types.ts';

/** Owns allocations even when feature mounting fails before returning an instance. */
class ResourceScope implements ExperienceContext {
  private layers = new Set<OverlayLayer | ModelLayer>();
  private callbacks = new Set<(delta: number) => void>();
  private frame: number | undefined;
  private previousTime: number | undefined;
  private disposed = false;
  private renderer?: ExperienceServices;
  private waiting: (() => void)[] = [];
  private onError: (error: unknown) => void;

  constructor(
    services: ExperienceServices | undefined,
    onError: (error: unknown) => void,
  ) {
    this.renderer = services;
    this.onError = onError;
  }

  private get services() {
    if (!this.renderer) throw new Error('The 3D scene is not ready');
    return this.renderer;
  }

  onSceneReady(callback: () => void) {
    if (this.disposed) return;
    if (this.renderer) callback();
    else this.waiting.push(callback);
  }

  attachScene(services: ExperienceServices) {
    if (this.disposed || this.renderer) return;
    this.renderer = services;
    try {
      for (const ready of this.waiting) ready();
    } catch (error) {
      this.onError(error);
    }
    this.waiting.length = 0;
  }

  createLayer(): OverlayLayer {
    if (this.disposed) throw new Error('Experience is disabled');
    const layer = this.services.createLayer();
    this.layers.add(layer);
    return layer;
  }

  createModelLayer(): ModelLayer {
    if (this.disposed) throw new Error('Experience is disabled');
    const layer = this.services.createModelLayer();
    this.layers.add(layer);
    return {
      setGroups: (groups) => layer.setGroups(groups),
      setSurface: (surface) => layer.setSurface(surface),
      watchView: (handler) =>
        layer.watchView((ray) => {
          if (this.disposed) return;
          try {
            handler(ray);
          } catch (error) {
            this.onError(error);
          }
        }),
      setLabels: (labels) => layer.setLabels(labels),
      focusInput: () => {
        if (!this.disposed) layer.focusInput();
      },
      setInput: (handler) =>
        layer.setInput((event) => {
          if (this.disposed) return;
          try {
            return handler(event);
          } catch (error) {
            this.onError(error);
          }
        }),
      dispose: () => layer.dispose(),
    };
  }

  onFrame(callback: (delta: number) => void): () => void {
    if (this.disposed) throw new Error('Experience is disabled');
    this.callbacks.add(callback);
    this.schedule();
    return () => {
      this.callbacks.delete(callback);
      if (!this.callbacks.size) this.stopFrames();
    };
  }

  private schedule() {
    if (!this.disposed && this.callbacks.size && this.frame === undefined)
      this.frame = this.services.requestFrame(this.tick);
  }

  private tick = (timestamp: number) => {
    this.frame = undefined;
    if (this.disposed) return;
    const delta =
      this.previousTime === undefined
        ? 0
        : Math.min(0.1, Math.max(0, (timestamp - this.previousTime) / 1000));
    this.previousTime = timestamp;
    try {
      for (const callback of this.callbacks) callback(delta);
    } catch (error) {
      this.onError(error);
      return;
    }
    this.schedule();
  };

  private stopFrames() {
    if (this.frame !== undefined) this.services.cancelFrame(this.frame);
    this.frame = undefined;
    this.previousTime = undefined;
  }

  dispose() {
    if (this.disposed) return;
    this.disposed = true;
    this.stopFrames();
    this.waiting.length = 0;
    this.callbacks.clear();
    const errors: unknown[] = [];
    for (const layer of this.layers) {
      try {
        layer.dispose();
      } catch (error) {
        errors.push(error);
      }
    }
    this.layers.clear();
    if (errors.length)
      throw new AggregateError(errors, 'Overlay cleanup failed');
  }
}

type Entry = {
  definition: ExperienceDefinition;
  generation: number;
  state: ExperienceState;
  scope?: ResourceScope;
  instance?: ExperienceInstance;
  loading?: AbortController;
};

/** Optional experiences never control the lifetime of the base city. */
export class ExperienceManager {
  private entries = new Map<string, Entry>();
  private services?: ExperienceServices;
  private onChange: (states: readonly ExperienceState[]) => void;
  private disposed = false;

  constructor(
    definitions: readonly ExperienceDefinition[],
    services: ExperienceServices | undefined,
    onChange: (states: readonly ExperienceState[]) => void,
  ) {
    this.services = services;
    this.onChange = onChange;
    for (const definition of definitions) {
      if (this.entries.has(definition.id))
        throw new Error(`Duplicate experience: ${definition.id}`);
      this.entries.set(definition.id, {
        definition,
        generation: 0,
        state: { id: definition.id, status: 'off' },
      });
    }
  }

  get states(): readonly ExperienceState[] {
    return [...this.entries.values()].map(({ state }) => ({ ...state }));
  }

  /** A 2D entry point can mount before the city has a WebGL renderer. */
  attachScene(services: ExperienceServices) {
    if (this.disposed || this.services) return;
    this.services = services;
    for (const entry of this.entries.values())
      entry.scope?.attachScene(services);
  }

  async setEnabled(id: string, enabled: boolean): Promise<void> {
    if (this.disposed) return;
    const entry = this.entries.get(id);
    if (!entry) throw new Error(`Unknown experience: ${id}`);
    if (enabled && ['loading', 'on'].includes(entry.state.status)) return;
    const generation = ++entry.generation;
    const cleanupError = this.release(entry);
    if (cleanupError) {
      this.update(
        entry,
        'error',
        'The experience could not clean up. Reload the viewer.',
      );
      return;
    }
    if (!enabled) {
      this.update(entry, 'off');
      return;
    }
    const loading = new AbortController();
    entry.loading = loading;
    this.update(entry, 'loading');
    try {
      const experience = await entry.definition.load(loading.signal);
      if (this.disposed || generation !== entry.generation) return;
      entry.loading = undefined;
      const scope = new ResourceScope(this.services, () =>
        this.fail(entry, generation),
      );
      entry.scope = scope;
      entry.instance = experience.mount(scope);
      this.update(entry, 'on');
    } catch {
      this.fail(entry, generation);
    }
  }

  private fail(entry: Entry, generation: number) {
    if (this.disposed || generation !== entry.generation) return;
    entry.generation++;
    const cleanupError = this.release(entry);
    this.update(
      entry,
      'error',
      cleanupError
        ? 'The experience could not clean up. Reload the viewer.'
        : 'This experience stopped. Turn it on to try again.',
    );
  }

  private update(
    entry: Entry,
    status: ExperienceState['status'],
    message?: string,
  ) {
    entry.state = {
      id: entry.definition.id,
      status,
      ...(entry.instance?.controls !== undefined
        ? { controls: entry.instance.controls }
        : {}),
      ...(message ? { message } : {}),
    };
    if (!this.disposed) this.onChange(this.states);
  }

  private release(entry: Entry): boolean {
    entry.loading?.abort();
    entry.loading = undefined;
    // Stop all managed work even if feature-specific cleanup throws.
    const { instance, scope } = entry;
    entry.instance = undefined;
    entry.scope = undefined;
    let failed = false;
    try {
      scope?.dispose();
    } catch {
      failed = true;
    }
    try {
      instance?.dispose();
    } catch {
      failed = true;
    }
    return failed;
  }

  dispose() {
    if (this.disposed) return;
    this.disposed = true;
    for (const entry of this.entries.values()) {
      entry.generation++;
      this.release(entry);
      entry.state = { id: entry.definition.id, status: 'off' };
    }
  }
}
