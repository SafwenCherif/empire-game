import type {
  Castle,
  EmpireEconomyState,
  Mobilization,
  MobilizationAssessment,
  SiegeForce,
  SiegeSetup,
} from '@empire/domain';

export interface ReinforcementOption {
  empireId: string;
  name: string;
  color: string;
  economy: EmpireEconomyState;
  /** Distance from the empire's heartland to the castle. */
  distanceKm: number;
}

export interface SiegeLaunch {
  castle: Castle;
  year: number;
  attacker: {
    empireId: string;
    name: string;
    color: string;
    mobilization: Mobilization;
    assessment: MobilizationAssessment;
  };
  /** The empire holding the castle, if any. */
  holder: {
    empireId: string | null;
    name: string | null;
    color: string | null;
  };
  setup: SiegeSetup;
  /** The besieger and its allies, who can be called to help. */
  reinforcementOptions: readonly ReinforcementOption[];
}

export interface ReinforcementCall {
  force: SiegeForce;
  mobilization: Mobilization;
  assessment: MobilizationAssessment;
  distanceKm: number;
}
