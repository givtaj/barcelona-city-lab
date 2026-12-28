import type {
  ExperienceContext,
  InputResponse,
  ModelInput,
  ModelLayer,
  ModelRay,
} from '../../lib/experiences/types.ts';
import { loadCity, type ShadeCity } from './city.ts';
import { ShadePlanner, type InitialSearch } from './planner.ts';
import type { Suggestion } from './priorities.ts';
import {
  behindWall,
  camera,
  clearView,
  distance,
  locations,
  openSpot,
  square,
  type View,
} from './locations.ts';
import {
  benchBaseline,
  candidates,
  extraGround,
  studySpot,
} from './shadows.ts';
import {
  groundSurface,
  localHours,
  ink,
  neighborhood,
  type Neighborhood,
} from './surface.ts';
import { groups, labels, planting } from './geometry.ts';
import {
  adjustments,
  limit,
  newCanopy,
  position,
  problem,
  validLayout,
  type Adjustment,
} from './placement.ts';
import {
  coverage,
  dailyShade,
  day,
  atLocation,
  modelPoint,
  paving,
  end,
  hitTest,
  intersect,
  preset,
  start,
  sun,
  type Canopy,
  type Layout,
  type Point,
} from './simulation.ts';

type Design = {
  canopies: readonly Canopy[];
  selected?: number;
  layout?: Layout;
};
export type SavedLayout = {
  canopies: readonly Canopy[];
  selected: number;
  pin: Point;
};
type Mode = 'add' | 'move' | 'drag';

function replace(design: Design, canopy: Canopy): Design {
  const others = design.canopies;
  return {
    canopies: others.some((item) => item.id === canopy.id)
      ? others.map((item) => (item.id === canopy.id ? canopy : item))
      : [...others, canopy],
    selected: canopy.id,
  };
}

function example(layout: Layout): Design {
  const canopies = preset(layout);
  return { canopies, layout, selected: canopies[0]?.id };
}

/** The panel and the model share one editor. A drag is one undoable edit. */
export class ShadeEditor {
  readonly planner: ShadePlanner;
  private trial?: {
    site: Suggestion;
    visible: boolean;
    hours?: ReturnType<typeof localHours>;
    showHours: boolean;
    previous: {
      minute: number;
      spot: ReturnType<typeof studySpot>;
      location: string;
      shadeOnly: boolean;
      camera: ReturnType<typeof camera>;
    };
  };
  private context: ExperienceContext;
  private layer?: ModelLayer;
  private listeners = new Set<() => void>();
  private design = example('staggered');
  private past: Design[] = [];
  private future: Design[] = [];
  private mode?: Mode;
  private shadeOnly = false;
  private adjusting?: Design;
  private preview?: Canopy;
  private anchor?: Point;
  private warning?: string;
  private note?: string;
  private minute = 660;
  private target = 6;
  private stop?: () => void;
  private disposed = false;
  private city: ShadeCity;
  private area?: Neighborhood;
  private vegetation?: ReturnType<typeof planting>;
  private labelKey = '';
  private camera = camera(square, 'street');
  private location = locations[0].id;
  private spot: ReturnType<typeof studySpot>;
  private squareBlockers: ReturnType<typeof candidates>;
  private baseline: ReturnType<typeof benchBaseline>[];
  private totals: ReturnType<typeof dailyShade>;
  private snapshot: ReturnType<ShadeEditor['read']>;

  constructor(context: ExperienceContext, city: ShadeCity) {
    this.context = context;
    this.city = city;
    this.planner = new ShadePlanner(city, () => this.refresh());
    this.squareBlockers = candidates(city, { u: 4.75, v: 2.25 }, 21);
    this.baseline = day.map((light) =>
      benchBaseline(this.squareBlockers, light),
    );
    this.totals = dailyShade(this.design.canopies, this.target, this.baseline);
    this.spot = studySpot(city, locations[0].point);
    this.snapshot = this.read();
    context.onSceneReady(() => {
      this.layer = context.createModelLayer();
      this.layer.setInput((event) => this.handle(event));
      this.render();
      this.layer.watchView((ray) => this.viewChanged(ray));
    });
  }

  private viewChanged(ray: ModelRay) {
    const center = intersect(ray);
    const range = (paving - ray.origin.z) / ray.direction.z;
    if (!center || range > 470 || !this.city.inside(center)) {
      if (!this.area) return;
      this.area = undefined;
      this.vegetation = undefined;
    } else {
      const size =
        range < 85 ? 192 : range < 170 ? 384 : range < 330 ? 768 : 1152;
      if (
        this.area?.size === size &&
        distance(this.area.center, center) < size * 0.13
      )
        return;
      this.area = neighborhood(this.city, center, size);
      this.vegetation = size <= 384 ? planting(this.area) : undefined;
    }
    this.refresh();
  }

  private read() {
    const proposal = this.trial?.visible ? this.trial.site.roof : this.preview;
    const design =
      proposal && !this.warning ? replace(this.design, proposal) : this.design;
    const light = sun(this.minute);
    const existing = benchBaseline(this.squareBlockers, light);
    const pin = this.spot.point;
    const timeline = this.spot.timeline(design.canopies);
    return {
      ...design,
      map: this.planner.state,
      trial: this.trial?.site,
      withTrial: this.trial?.visible,
      heatPeriod: this.trial?.showHours ? this.trial.hours?.period : undefined,
      selected: design.canopies.find((item) => item.id === design.selected),
      mode: this.mode,
      shadeOnly: this.shadeOnly,
      warning: this.warning,
      note: this.note,
      canUndo: this.past.length > 0,
      canRedo: this.future.length > 0,
      minute: this.minute,
      playing: Boolean(this.stop),
      target: this.target,
      light,
      camera: this.camera,
      overview: !this.area,
      pin,
      location: this.location,
      atSquare: distance(pin, square) < 40,
      study: this.spot.now(light, design.canopies),
      existingMinutes: this.spot.existing,
      extraMinutes: timeline.added,
      periods: timeline.periods,
      addedArea: extraGround(this.city, design.canopies, light, pin),
      existingLength: coverage([], light, existing).total,
      coverage: coverage(design.canopies, light, existing),
      daily:
        proposal && !this.warning
          ? dailyShade(design.canopies, this.target, this.baseline)
          : this.totals,
    };
  }

  getSnapshot = () => this.snapshot;
  subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };

  private render() {
    if (!this.layer || (this.planner.state && !this.trial)) return;
    const { light, coverage, atSquare, study, pin, heatPeriod } = this.snapshot;
    const visible = this.preview
      ? replace(this.design, this.preview)
      : this.trial?.visible
        ? replace(this.design, this.trial.site.roof)
        : this.design;
    this.layer.setGroups(
      groups(
        visible.canopies,
        visible.selected,
        !!this.warning && !!this.preview,
        this.mode && (this.mode !== 'drag' || this.preview)
          ? this.vegetation?.faded
          : this.vegetation?.normal,
        heatPeriod ? { ...coverage, rows: [] } : coverage,
        this.shadeOnly,
      ),
    );
    this.layer.setSurface(
      heatPeriod && this.trial?.hours
        ? this.trial.visible
          ? this.trial.hours.after
          : this.trial.hours.before
        : this.area
          ? groundSurface(
              this.area,
              light,
              this.snapshot.canopies,
              this.trial?.site.plot?.polygon,
              this.trial?.site.walk?.path,
            )
          : undefined,
    );
    const key = [
      pin.u,
      pin.v,
      !!this.trial,
      !!heatPeriod,
      ...(this.area
        ? atSquare && !this.trial
          ? []
          : study.seats.map((s) => s.source)
        : ['map', ...this.design.canopies.map((c) => [c.u, c.v])]),
    ].join('/');
    if (key !== this.labelKey) {
      this.labelKey = key;
      this.layer.setLabels([
        ...labels,
        ...(atSquare && !this.trial
          ? []
          : study.seats
              .filter((s) => distance(s, pin) > 0.6)
              .map((s) => ({
                position: modelPoint(s.u, s.v, 0.55),
                dot: heatPeriod ? '#ffffff' : ink[s.source],
                size: 7,
              }))),
        ...(this.area
          ? []
          : this.design.canopies.map((c) => ({
              position: modelPoint(c.u, c.v, c.height),
              dot: '#008988',
              size: 10,
              maxDistance: 30000,
            }))),
        {
          position: modelPoint(pin.u, pin.v, 0.58),
          dot: '#e94c32',
          size: 12,
          maxDistance: 30000,
        },
      ]);
    }
  }

  private refresh() {
    if (this.disposed) return;
    this.snapshot = this.read();
    this.render();
    for (const listener of this.listeners) listener();
  }

  private resetTool() {
    this.note = undefined;
    this.mode = undefined;
    this.anchor = undefined;
    this.preview = undefined;
    this.warning = undefined;
  }

  cancel() {
    if (this.trial) return this.returnToMap();
    if (this.planner.state) return this.closeHeatmap();
    this.resetTool();
    this.refresh();
  }

  toggleRoofs() {
    this.shadeOnly = !this.shadeOnly;
    this.resetTool();
    this.refresh();
  }

  openHeatmap(initial?: InitialSearch) {
    if (this.disposed || this.trial) return;
    this.stop?.();
    this.stop = undefined;
    this.resetTool();
    return this.planner.open(this.design.canopies, initial);
  }

  private endTrial() {
    if (!this.trial) return;
    this.stop?.();
    this.stop = undefined;
    Object.assign(this, this.trial.previous);
    this.trial = undefined;
  }

  closeHeatmap() {
    this.endTrial();
    this.planner.close();
    this.resetTool();
    this.refresh();
  }

  studyArea(point: Point) {
    const ground = openSpot(this.city, point);
    if (!ground) return false;
    this.endTrial();
    this.planner.close();
    this.pin(ground);
    this.view('top');
    return true;
  }

  // Preview is a temporary view of the same editor. The original design,
  // selection and undo history stay intact until the user accepts a roof.
  previewSite(at?: { longitude: number; latitude: number }) {
    if (this.trial || this.design.canopies.length >= limit) return;
    if (at) {
      const map = this.planner.state;
      if (map?.status !== 'ready') return;
      // Five-decimal coordinates identify the pin to within one metre.
      const point = atLocation(at.longitude, at.latitude);
      const index = map.suggestions.findIndex(
        (s) => distance(s.pin, point) < 1,
      );
      if (index < 0) return;
      if (index !== map.selected) this.planner.choose(index);
    }
    const site = this.planner.selected;
    if (!site) return;
    const { minute, spot, location, shadeOnly, camera } = this;
    this.trial = {
      site,
      visible: true,
      showHours: false,
      previous: { minute, spot, location, shadeOnly, camera },
    };
    this.spot = studySpot(this.city, site.pin);
    this.minute = site.minute;
    this.shadeOnly = false;
    this.location = 'custom';
    this.view('street');
  }

  compareSite() {
    if (!this.trial) return;
    this.trial.visible = !this.trial.visible;
    this.refresh();
  }

  toggleHours() {
    const map = this.planner.state;
    const trial = this.trial;
    if (!trial || map?.status !== 'ready') return;
    this.stop?.();
    this.stop = undefined;
    // Both sides of the comparison share the same baseline. No camera
    // movement or Before / With canopy switch needs another ray cast.
    trial.hours ??= localHours(
      this.city,
      trial.site,
      map.period,
      this.design.canopies,
    );
    trial.showHours = !trial.showHours;
    if (
      trial.showHours &&
      (!this.area ||
        this.area.size > 384 ||
        distance(this.area.center, trial.site.pin) > 35)
    )
      this.view('street');
    else this.refresh();
  }

  returnToMap() {
    this.endTrial();
    this.refresh();
  }

  acceptSite() {
    if (!this.trial || this.design.canopies.length >= limit) return;
    const roof = this.trial.site.roof;
    if (problem(roof, this.design.canopies, this.city)) return;
    this.trial = undefined;
    this.planner.close();
    this.shadeOnly = false;
    this.commit(replace(this.design, roof));
  }

  private pin(p: Point, location = 'custom') {
    this.location = location;
    this.spot = studySpot(this.city, { u: p.u, v: p.v });
    if (!this.selected || distance(this.selected, p) > 45) {
      const nearest = this.design.canopies
        .filter((c) => distance(c, p) <= 45)
        .sort((a, b) => distance(a, p) - distance(b, p))[0];
      this.design = { ...this.design, selected: nearest?.id };
    }
  }

  // When entering from a city destination, start a blank study there.
  // Later navigation preserves every roof and its undo history.
  openAt(id: string) {
    this.design = example('empty');
    this.totals = dailyShade([], this.target, this.baseline);
    if (id === 'overview') this.view('city');
    else this.go(id);
  }

  go(id: string) {
    const place = locations.find((option) => option.id === id);
    if (!place) return;
    this.endTrial();
    if (this.planner.state?.status === 'ready') {
      this.planner.search(this.planner.state.period, place.point);
      return;
    }
    this.planner.close();
    this.pin(place.point, id);
    this.view(id === 'universitat' ? 'street' : 'top');
  }

  locate(latitude: number, longitude: number) {
    const point = atLocation(longitude, latitude);
    const error = this.city.ground(point);
    if (error) return error;
    this.pin(point);
    this.view('top');
  }

  view(view: View) {
    const selected = this.trial?.site.roof ?? this.selected;
    const target =
      view === 'close' && selected
        ? selected
        : this.location === 'universitat'
          ? square
          : this.spot.point;
    if (
      view === 'close' &&
      !this.trial &&
      this.selected &&
      distance(this.spot.point, this.selected) > 35
    )
      this.pin(this.selected);
    this.camera = clearView(this.city, target, view, selected);
    this.resetTool();
    this.refresh();
  }

  findSelected() {
    const roof = this.selected;
    if (!roof) return;
    this.pin(roof);
    this.view('top');
  }

  private inspect(ray: ModelRay) {
    const p = intersect(ray);
    this.resetTool();
    const wide = !this.area || this.area.size >= 768;
    const roof =
      p && !this.area
        ? this.design.canopies.find((c) => distance(c, p) < 40)
        : undefined;
    const ground = roof ?? (p && wide ? openSpot(this.city, p) : p);
    if (!ground || !p) this.warning = 'Choose land inside the city model.';
    else if (this.city.ground(ground)) this.warning = this.city.ground(ground);
    else if (!wide && behindWall(this.city, ray, p))
      this.warning = 'A building blocks this spot. Try Top view.';
    else {
      this.pin(ground);
      if (wide || distance(this.area!.center, ground) > 50)
        this.camera = camera(ground, 'top');
      if (ground !== p && !roof)
        this.note = 'Pin moved to nearby open ground · Tap to refine';
    }
    this.refresh();
  }

  private restore(design: Design) {
    this.resetTool();
    this.design = design;
    if (this.selected && distance(this.spot.point, this.selected) > 45) {
      this.design = { ...this.design, selected: undefined };
    }
    this.totals = dailyShade(design.canopies, this.target, this.baseline);
    this.refresh();
  }

  private commit(design: Design) {
    this.past = [...this.past.slice(-99), this.design];
    this.future = [];
    this.restore(design);
  }

  undo() {
    const previous = this.past.pop();
    if (!previous) return;
    this.future.push(this.design);
    this.restore(previous);
  }
  redo() {
    const next = this.future.pop();
    if (!next) return;
    this.past.push(this.design);
    this.restore(next);
  }
  load(layout: Layout) {
    if (layout !== 'empty') {
      this.pin(locations[0].point, locations[0].id);
      this.camera = camera(square, 'street');
    }
    this.commit(example(layout));
  }
  validate(value: unknown): SavedLayout | undefined {
    const raw = Array.isArray(value) ? { canopies: value } : value;
    if (
      !raw ||
      typeof raw !== 'object' ||
      !('canopies' in raw) ||
      !validLayout(raw.canopies, this.city)
    )
      return;
    const { canopies } = raw;
    const selected = 'selected' in raw ? raw.selected : undefined;
    const focus = canopies.find((c) => c.id === selected) ?? canopies[0];
    const spot = 'pin' in raw ? raw.pin : undefined;
    const pin =
      spot &&
      typeof spot === 'object' &&
      'u' in spot &&
      'v' in spot &&
      typeof spot.u === 'number' &&
      typeof spot.v === 'number' &&
      !this.city.ground(spot as Point)
        ? { u: spot.u, v: spot.v }
        : { u: focus.u, v: focus.v };
    return { canopies, pin, selected: focus.id };
  }
  loadSaved(value: unknown) {
    const saved = this.validate(value);
    if (!saved) return;
    this.pin(saved.pin);
    this.camera = camera(saved.pin, 'top');
    const selected = saved.canopies.find((c) => c.id === saved.selected);
    this.commit({
      canopies: saved.canopies,
      selected:
        selected && distance(selected, saved.pin) <= 45
          ? selected.id
          : undefined,
    });
  }

  select(id: number) {
    const roof = this.design.canopies.find((c) => c.id === id);
    if (!roof) return;
    this.design = { ...this.design, selected: id };
    if (distance(roof, this.spot.point) > 45) this.findSelected();
    else this.cancel();
  }
  remove() {
    if (this.design.selected === undefined) return;
    const canopies = this.design.canopies.filter(
      (c) => c.id !== this.design.selected,
    );
    this.commit({
      canopies,
      selected: canopies.findLast((c) => distance(c, this.spot.point) <= 45)
        ?.id,
      layout: canopies.length ? undefined : 'empty',
    });
  }

  private get selected() {
    return this.design.canopies.find((c) => c.id === this.design.selected);
  }

  private change(next: Canopy, merge = false) {
    this.resetTool();
    this.warning = problem(next, this.design.canopies, this.city);
    if (this.warning) this.refresh();
    else if (merge) this.restore(replace(this.design, next));
    else this.commit(replace(this.design, next));
  }

  startAdjustment() {
    this.adjusting = this.design;
  }
  finishAdjustment() {
    this.adjusting = undefined;
  }

  adjust(field: Adjustment, value: number) {
    const current = this.selected;
    const { min, max, step } = adjustments[field];
    if (!current || !Number.isFinite(value)) return;
    const amount = Math.max(
      min,
      Math.min(max, Math.round(value / step) * step),
    );
    const merge = !!this.adjusting && this.past.at(-1) === this.adjusting;
    if (amount !== current[field])
      this.change({ ...current, [field]: amount }, merge);
  }

  nudge(u: number, v: number) {
    const current = this.selected;
    if (current)
      this.change(position(current, { u: current.u + u, v: current.v + v }));
  }

  setTarget(target: 6 | 10) {
    this.target = target;
    this.totals = dailyShade(this.design.canopies, target, this.baseline);
    this.refresh();
  }
  setTime(minute: number) {
    if (!Number.isFinite(minute)) return;
    if (this.trial) this.trial.showHours = false;
    this.stop?.();
    this.stop = undefined;
    this.minute = Math.max(start, Math.min(end, Math.round(minute)));
    this.refresh();
  }

  play() {
    if (this.disposed) return;
    if (this.trial) this.trial.showHours = false;
    if (this.stop) return this.setTime(this.minute);
    if (this.minute === end) this.minute = start;
    let time = this.minute;
    this.stop = this.context.onFrame((delta) => {
      time += delta * 30;
      if (time >= end) return this.setTime(end);
      if (Math.floor(time) !== this.minute) {
        this.minute = Math.floor(time);
        this.refresh();
      }
    });
    this.refresh();
  }

  begin(mode: 'add' | 'move') {
    if (mode === 'add' ? this.design.canopies.length >= limit : !this.selected)
      return;
    this.resetTool();
    this.shadeOnly = false;
    this.mode = mode;
    this.layer?.focusInput();
    this.refresh();
  }

  atPin() {
    if (this.mode !== 'move' && this.design.canopies.length >= limit) return;
    if (!this.mode) this.begin('add');
    this.propose(this.spot.point);
    this.drop();
  }

  private propose(point: Point) {
    const current =
      this.mode === 'add' ? newCanopy(this.design.canopies) : this.selected;
    if (!current) return;
    const next = position(current, point);
    if (this.preview?.u === next.u && this.preview.v === next.v) return;
    this.preview = next;
    this.warning = problem(next, this.design.canopies, this.city);
    this.refresh();
  }

  private aim(ray: ModelRay) {
    const current = this.selected;
    const point = intersect(ray, this.anchor ? current?.height : 0);
    if (!point) {
      this.preview = undefined;
      this.warning = 'Point at open ground in the city.';
      this.refresh();
      return;
    }
    if (this.anchor && current) {
      point.u += current.u - this.anchor.u;
      point.v += current.v - this.anchor.v;
    }
    if (
      !this.anchor &&
      this.city.inside(point) &&
      behindWall(this.city, ray, point)
    ) {
      this.preview = undefined;
      this.warning = 'A building blocks this spot. Try Top view.';
      this.refresh();
      return;
    }
    this.propose(point);
  }

  private drop() {
    const current = this.selected;
    const next = this.preview;
    if (!next || this.warning) {
      if (this.mode === 'drag') {
        this.mode = undefined;
        this.anchor = undefined;
        this.preview = undefined;
        this.refresh();
      }
      return;
    }
    if (this.mode !== 'add' && next.u === current?.u && next.v === current.v)
      this.cancel();
    else {
      if (distance(this.spot.point, next) > 45 || !this.area) {
        this.pin(next);
        this.camera = camera(next, 'top');
      }
      this.commit(replace(this.design, next));
    }
  }

  private key(event: Extract<ModelInput, { type: 'key' }>): InputResponse {
    if (event.key === 'Escape') this.cancel();
    else if (event.key === 'Enter' && this.mode) {
      if (!this.preview) this.aim(event.ray);
      this.drop();
    } else if (event.key === 'Enter') this.inspect(event.ray);
    else if (event.key === 'Delete' && !this.mode) this.remove();
    else if (event.shift) {
      const arrows: Record<string, [number, number]> = {
        ArrowLeft: [-0.25, 0],
        ArrowRight: [0.25, 0],
        ArrowDown: [0, -0.25],
        ArrowUp: [0, 0.25],
      };
      const offset = arrows[event.key];
      if (!offset) return;
      if (this.mode) {
        if (!this.preview) this.aim(event.ray);
        if (this.preview)
          this.propose({
            u: this.preview.u + offset[0],
            v: this.preview.v + offset[1],
          });
      } else this.nudge(...offset);
    } else return;
    return 'grab';
  }

  private handle(event: ModelInput): InputResponse {
    if (this.disposed) return;
    if (this.planner.state) {
      if (event.type === 'key' && event.key === 'Escape') this.cancel();
      return;
    }
    if (event.type === 'key') return this.key(event);
    if (event.type === 'cancel') {
      this.cancel();
      return;
    }
    if (event.type === 'leave') {
      if (this.preview && this.mode !== 'drag') {
        this.preview = undefined;
        this.warning = undefined;
        this.refresh();
      }
      return;
    }
    if (!('ray' in event)) return;
    if (event.type === 'tap') {
      this.inspect(event.ray);
      return;
    }
    if (this.mode) {
      this.aim(event.ray);
      if (event.type === 'up') this.drop();
      return this.mode === 'drag'
        ? 'grabbing'
        : this.mode
          ? 'crosshair'
          : 'grab';
    }
    if (this.shadeOnly || !this.area) return;
    const hit = hitTest(event.ray, this.design.canopies);
    if (
      !hit ||
      behindWall(
        this.city,
        event.ray,
        intersect(event.ray, hit.height)!,
        hit.height,
      )
    )
      return;
    if (event.type === 'down') {
      this.resetTool();
      this.design = { ...this.design, selected: hit.id };
      this.mode = 'drag';
      this.anchor = intersect(event.ray, hit.height);
      this.refresh();
      return 'grabbing';
    }
    return 'grab';
  }

  dispose() {
    if (this.disposed) return;
    this.disposed = true;
    this.stop?.();
    this.planner.dispose();
    this.listeners.clear();
    this.layer?.dispose();
  }
}

export async function load(signal: AbortSignal) {
  const city = await loadCity(signal);
  return { mount: (context: ExperienceContext) => mount(context, city) };
}

export function mount(context: ExperienceContext, city: ShadeCity) {
  const controls = new ShadeEditor(context, city);
  return { controls, dispose: () => controls.dispose() };
}
