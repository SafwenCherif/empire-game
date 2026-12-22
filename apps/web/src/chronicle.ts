import type { EmpireEconomy } from '@empire/domain';
export interface Decision {
  title: string;
  story: string;
  choices: {
    label: string;
    gold: number;
    food: number;
    support: number;
    benefit: Partial<EmpireEconomy>;
  }[];
}
export function chronicle(
  capital: string,
  years: number,
  districts: number,
  support: number,
): Decision | null {
  if (years < 1 || years % 3 !== 1) return null;
  if (support < 45)
    return {
      title: 'Les portes du palais',
      story:
        'À ' +
        capital +
        ', les artisans refusent de livrer les casernes. Les gardes attendent un ordre.',
      choices: [
        {
          label: 'Payer les arriérés · 80 or, +16 soutien',
          gold: 80,
          food: 0,
          support: 16,
          benefit: {},
        },
        {
          label: 'Négocier un armistice · −5 préparation, +6 soutien',
          gold: 0,
          food: 0,
          support: 6,
          benefit: { readiness: -5 },
        },
      ],
    };
  if (districts >= 3 && years % 2 === 0)
    return {
      title: 'Une province sans gouverneur',
      story:
        'Les notables de la dernière conquête réclament une charte. Le général veut réquisitionner leurs ateliers.',
      choices: [
        {
          label: 'Charte · 60 or, +14 revenus, +6 soutien',
          gold: 60,
          food: 0,
          support: 6,
          benefit: { income: 14 },
        },
        {
          label: 'Réquisition · +3 canons, −8 soutien',
          gold: 0,
          food: 0,
          support: -8,
          benefit: { cannons: 3 },
        },
      ],
    };
  if (years % 2 === 0)
    return {
      title: 'La rivière a débordé',
      story:
        'Au pied des remparts de ' +
        capital +
        ', les paysans demandent de nouvelles digues. Les greniers sont menacés.',
      choices: [
        {
          label: 'Endiguer · 90 or, +18 récolte',
          gold: 90,
          food: 0,
          support: 3,
          benefit: { harvest: 18 },
        },
        {
          label: 'Évacuer · −12 blé, −3 soutien',
          gold: 0,
          food: 12,
          support: -3,
          benefit: {},
        },
      ],
    };
  return {
    title: 'Le choix des forgerons',
    story:
      'Les maîtres de forge de ' +
      capital +
      ' peuvent équiper les recrues ou fabriquer des charrues avant les semailles.',
    choices: [
      {
        label: 'Équiper la garde · 48 or, +6 préparation, +1 canon',
        gold: 48,
        food: 0,
        support: 0,
        benefit: { readiness: 6, cannons: 1 },
      },
      {
        label: 'Forger les charrues · +10 récolte, +4 soutien',
        gold: 0,
        food: 0,
        support: 4,
        benefit: { harvest: 10 },
      },
    ],
  };
}
