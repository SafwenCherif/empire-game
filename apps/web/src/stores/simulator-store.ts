import { create } from 'zustand';
import type { WorldSnapshot } from '../services/worlds-api.js';

interface SimulatorStore {
  snapshot: WorldSnapshot | null;
  isLoading: boolean;
  error: string | null;
  selectedTerritoryId: string | null;
  selectedEmpireId: string | null;
  selectedCastleId: string | null;
  timelineYear: number | null;
  isPlaying: boolean;
  playbackSpeed: 1 | 2 | 4;
  setSnapshot: (snapshot: WorldSnapshot) => void;
  setLoading: (isLoading: boolean) => void;
  setError: (error: string | null) => void;
  selectTerritory: (territoryId: string | null) => void;
  selectEmpire: (empireId: string | null) => void;
  selectCastle: (castleId: string | null) => void;
  setTimelineYear: (year: number) => void;
  togglePlayback: () => void;
  stepBackward: () => void;
  stepForward: (endYear: number) => void;
  setPlaybackSpeed: (speed: 1 | 2 | 4) => void;
}

export const useSimulatorStore = create<SimulatorStore>((set) => ({
  snapshot: null,
  isLoading: true,
  error: null,
  selectedTerritoryId: null,
  selectedEmpireId: null,
  selectedCastleId: null,
  timelineYear: null,
  isPlaying: false,
  playbackSpeed: 1,
  setSnapshot: (snapshot) =>
    set({
      snapshot,
      error: null,
      selectedEmpireId: null,
      selectedTerritoryId: null,
      selectedCastleId: null,
      timelineYear: snapshot.world.currentYear,
      isPlaying: false,
    }),
  setLoading: (isLoading) => set({ isLoading }),
  setError: (error) => set({ error }),
  selectTerritory: (selectedTerritoryId) =>
    set({
      selectedTerritoryId,
      selectedEmpireId: null,
      selectedCastleId: null,
    }),
  selectEmpire: (selectedEmpireId) =>
    set({
      selectedEmpireId,
      selectedTerritoryId: null,
      selectedCastleId: null,
    }),
  selectCastle: (selectedCastleId) =>
    set({
      selectedCastleId,
      selectedTerritoryId: null,
      selectedEmpireId: null,
    }),
  setTimelineYear: (year) =>
    set((state) => ({
      timelineYear: state.snapshot
        ? Math.max(
            state.snapshot.world.startYear,
            Math.min(state.snapshot.world.endYear, year),
          )
        : year,
      isPlaying: false,
    })),
  togglePlayback: () =>
    set((state) => ({
      isPlaying:
        state.snapshot && state.timelineYear !== null
          ? !state.isPlaying &&
            state.timelineYear < state.snapshot.world.endYear
          : false,
    })),
  stepBackward: () =>
    set((state) => ({
      timelineYear:
        state.snapshot && state.timelineYear !== null
          ? Math.max(state.snapshot.world.startYear, state.timelineYear - 1)
          : state.timelineYear,
      isPlaying: false,
    })),
  stepForward: (endYear) =>
    set((state) => {
      if (state.timelineYear === null) return { isPlaying: false };
      const timelineYear = Math.min(endYear, state.timelineYear + 1);
      return {
        timelineYear,
        isPlaying: timelineYear < endYear && state.isPlaying,
      };
    }),
  setPlaybackSpeed: (playbackSpeed) => set({ playbackSpeed }),
}));
