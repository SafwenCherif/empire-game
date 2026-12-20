import { describe, expect, it } from 'vitest';
import { BadRequestException } from '@nestjs/common';
import { parseCreateConquestTerritoryRequest } from './territory-request.js';

const validRequest = {
  name: 'New March',
  geometry: {
    type: 'Polygon',
    coordinates: [
      [
        [10, 30],
        [12, 30],
        [12, 32],
        [10, 32],
        [10, 30],
      ],
    ],
  },
  defenderEmpireId: 'empire-defender',
  attackerEmpireId: 'empire-attacker',
};

describe('parseCreateConquestTerritoryRequest', () => {
  it('parses and trims a closed polygon request', () => {
    expect(
      parseCreateConquestTerritoryRequest({
        ...validRequest,
        name: ' New March ',
      }),
    ).toMatchObject({ name: 'New March', geometry: validRequest.geometry });
  });

  it('rejects open rings', () => {
    const geometry = {
      ...validRequest.geometry,
      coordinates: [
        [
          [10, 30],
          [12, 30],
          [12, 32],
          [10, 32],
        ],
      ],
    };
    expect(() =>
      parseCreateConquestTerritoryRequest({ ...validRequest, geometry }),
    ).toThrow(BadRequestException);
  });

  it('accepts an interior ring so clipped sea stays outside the land territory', () => {
    const geometry = {
      type: 'Polygon',
      coordinates: [
        [
          [10, 30],
          [14, 30],
          [14, 34],
          [10, 34],
          [10, 30],
        ],
        [
          [11, 31],
          [11, 32],
          [12, 32],
          [12, 31],
          [11, 31],
        ],
      ],
    };

    expect(
      parseCreateConquestTerritoryRequest({ ...validRequest, geometry })
        .geometry.coordinates,
    ).toHaveLength(2);
  });

  it('accepts tiny disconnected fragments when the overall MultiPolygon has area', () => {
    const polygon = validRequest.geometry.coordinates;
    const tinyFragment = [
      [10, 30],
      [10.00001, 30],
      [10.00001, 30.00001],
      [10, 30.00001],
      [10, 30],
    ];
    expect(
      parseCreateConquestTerritoryRequest({
        ...validRequest,
        geometry: {
          type: 'MultiPolygon',
          coordinates: [polygon, [tinyFragment]],
        },
      }).geometry.type,
    ).toBe('MultiPolygon');
  });

  it('rejects unprocessed polygons with crossing edges', () => {
    const geometry = {
      ...validRequest.geometry,
      coordinates: [
        [
          [10, 30],
          [14, 34],
          [10, 34],
          [13, 30],
          [10, 30],
        ],
      ],
    };
    expect(() =>
      parseCreateConquestTerritoryRequest({ ...validRequest, geometry }),
    ).toThrow('The territory polygon edges must not cross each other.');
    expect(
      parseCreateConquestTerritoryRequest({
        ...validRequest,
        geometry,
        geometryProcessed: true,
      }).geometry.type,
    ).toBe('Polygon');
  });

  it('requires distinct defender and attacker empires', () => {
    expect(() =>
      parseCreateConquestTerritoryRequest({
        ...validRequest,
        attackerEmpireId: validRequest.defenderEmpireId,
      }),
    ).toThrow(BadRequestException);
  });

  it('allows a null defender for free-land claims', () => {
    expect(
      parseCreateConquestTerritoryRequest({
        ...validRequest,
        defenderEmpireId: null,
      }),
    ).toMatchObject({ defenderEmpireId: null });
  });

  it('allows an empty-string defender for free-land claims', () => {
    expect(
      parseCreateConquestTerritoryRequest({
        ...validRequest,
        defenderEmpireId: '',
      }),
    ).toMatchObject({ defenderEmpireId: null });
  });

  it('accepts a selected event year and new empire details', () => {
    expect(
      parseCreateConquestTerritoryRequest({
        ...validRequest,
        year: 1042,
        defenderEmpireId: null,
        attackerEmpireId: null,
        newEmpire: { name: 'Marcher Empire', color: '#336699' },
      }),
    ).toMatchObject({
      year: 1042,
      defenderEmpireId: null,
      attackerEmpireId: null,
      newEmpire: { name: 'Marcher Empire', color: '#336699' },
    });
  });

  it('rejects invalid new empire colors', () => {
    expect(() =>
      parseCreateConquestTerritoryRequest({
        ...validRequest,
        defenderEmpireId: null,
        attackerEmpireId: null,
        newEmpire: { name: 'Marcher Empire', color: 'red' },
      }),
    ).toThrow(BadRequestException);
  });

  it('accepts a siege for a known castle and attaches its name', () => {
    expect(
      parseCreateConquestTerritoryRequest({
        ...validRequest,
        siege: { castleId: 'krak-des-chevaliers', castleName: 'ignored' },
      }).siege,
    ).toMatchObject({
      castleId: 'krak-des-chevaliers',
      castleName: 'Krak des Chevaliers',
      outcome: 'FALLEN',
      scripted: false,
    });
  });

  it('rejects a siege for an unknown castle', () => {
    expect(() =>
      parseCreateConquestTerritoryRequest({
        ...validRequest,
        siege: { castleId: 'not-a-castle' },
      }),
    ).toThrow(BadRequestException);
  });

  it('validates siege outcome and sizes', () => {
    const base = { castleId: 'bran-castle' };
    expect(() =>
      parseCreateConquestTerritoryRequest({
        ...validRequest,
        siege: { ...base, outcome: 'HELD' },
      }),
    ).toThrow(BadRequestException);
    expect(() =>
      parseCreateConquestTerritoryRequest({
        ...validRequest,
        siege: { ...base, soldiers: -5 },
      }),
    ).toThrow(BadRequestException);
    expect(() =>
      parseCreateConquestTerritoryRequest({
        ...validRequest,
        siege: { ...base, cannons: 999999 },
      }),
    ).toThrow(BadRequestException);
    expect(
      parseCreateConquestTerritoryRequest({
        ...validRequest,
        siege: {
          ...base,
          outcome: 'PEACE',
          soldiers: 60,
          cannons: 12,
          weeks: 5,
          reinforcements: 1,
          seed: 'abc',
          scripted: true,
        },
      }).siege,
    ).toMatchObject({
      outcome: 'PEACE',
      soldiers: 60,
      cannons: 12,
      weeks: 5,
      reinforcements: 1,
      seed: 'abc',
      scripted: true,
    });
  });

  it('accepts economy deltas and rejects bad ones', () => {
    expect(
      parseCreateConquestTerritoryRequest({
        ...validRequest,
        economyDeltas: { a: { treasury: -500, manpower: -3 } },
      }).economyDeltas,
    ).toEqual({ a: { treasury: -500, manpower: -3 } });
    expect(() =>
      parseCreateConquestTerritoryRequest({
        ...validRequest,
        economyDeltas: { a: { treasury: 'lots' } },
      }),
    ).toThrow(BadRequestException);
  });
});
