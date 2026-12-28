import type { ShadeCity } from './city.ts';
import { windows, withRoofs, type Grid, type TimeWindow } from './exposure.ts';
import {
  loadHeatmap,
  recommend,
  type Goal,
  type Heatmap,
  type Suggestion,
} from './priorities.ts';
import type { Canopy, Point } from './simulation.ts';
import { loadPedestrians } from './survey.ts';

export type Search = {
  status: 'ready';
  grid: Heatmap['grid'];
  period: TimeWindow;
  near?: Point;
  suggestions: Suggestion[];
  selected: number;
  goal: Goal;
  flow?: Uint8Array;
  trafficStatus?: 'loading' | 'error';
  plots: Heatmap['plots'];
};
export type MapState = { status: 'loading' | 'error' } | Search;
export type InitialSearch = { goal: Goal; period: TimeWindow['title'] };

// A failed or cancelled map read never takes down the live 3D editor.
// Retain the immutable survey only for the lifetime of this experience.
export class ShadePlanner {
  private city: ShadeCity;
  private update: () => void;
  private survey?: Heatmap;
  private grid?: Grid;
  private request?: AbortController;
  private trafficRequest?: AbortController;
  private roofs: readonly Canopy[] = [];
  private period: TimeWindow = windows[0];
  private goal: Goal = 'benches';
  private near?: Point;
  state?: MapState;

  constructor(city: ShadeCity, update: () => void) {
    this.city = city;
    this.update = update;
  }

  get selected() {
    const state = this.state;
    return state?.status === 'ready'
      ? state.suggestions[state.selected]
      : undefined;
  }

  async open(roofs: readonly Canopy[], initial?: InitialSearch) {
    this.close();
    this.roofs = roofs;
    // Apply the requested filters before the first ranking. A retry or a
    // subsequent visit retains the latest filters chosen in the editor.
    if (initial) {
      this.goal = initial.goal;
      this.period = windows.find((w) => w.title === initial.period)!;
      this.near = undefined;
    }
    if (!this.survey) {
      const request = new AbortController();
      this.request = request;
      this.state = { status: 'loading' };
      this.update();
      try {
        const survey = await loadHeatmap(this.city, request.signal);
        if (request.signal.aborted) return;
        this.survey = survey;
      } catch {
        if (request.signal.aborted) return;
        this.state = { status: 'error' };
        this.update();
        return;
      } finally {
        if (this.request === request) this.request = undefined;
      }
    }
    this.grid = withRoofs(this.survey.grid, roofs);
    this.search(this.period, this.near);
  }

  search(period: TimeWindow, near?: Point, goal = this.goal) {
    if (!this.survey || !this.grid) return;
    this.period = period;
    this.near = near;
    this.goal = goal;
    if (goal !== 'pedestrians') {
      this.trafficRequest?.abort();
      this.trafficRequest = undefined;
    }
    const flow =
      goal === 'pedestrians' ? this.survey.pedestrians?.flow : undefined;
    const pending = goal === 'pedestrians' && !flow;
    this.state = {
      status: 'ready',
      period,
      near,
      goal,
      flow,
      trafficStatus: pending ? 'loading' : undefined,
      plots: this.survey.plots,
      grid: this.grid,
      suggestions: recommend(
        this.survey,
        this.city,
        this.roofs,
        period,
        near,
        goal,
      ),
      selected: 0,
    };
    this.update();
    if (pending && !this.trafficRequest) void this.openTraffic();
  }

  // Keep the sun map and both other goals usable during a slow or failed
  // download. A change of hour or area shares the same in-flight survey.
  private async openTraffic() {
    const request = new AbortController();
    this.trafficRequest = request;
    try {
      const data = await loadPedestrians(this.city, request.signal);
      if (request.signal.aborted || !this.survey) return;
      this.survey.pedestrians = data;
      this.search(this.period, this.near);
    } catch {
      if (request.signal.aborted || this.state?.status !== 'ready') return;
      this.state = { ...this.state, trafficStatus: 'error' };
      this.update();
    } finally {
      if (this.trafficRequest === request) this.trafficRequest = undefined;
    }
  }
  choose(index: number) {
    if (this.state?.status !== 'ready' || !this.state.suggestions[index])
      return;
    this.state = { ...this.state, selected: index };
    this.update();
  }

  close() {
    this.request?.abort();
    this.request = undefined;
    this.trafficRequest?.abort();
    this.trafficRequest = undefined;
    this.state = undefined;
    this.grid = undefined;
    this.roofs = [];
  }

  dispose() {
    this.close();
    this.survey = undefined;
  }
}
