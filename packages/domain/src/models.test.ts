import { describe, expect, it } from 'vitest';
import { EVENT_TYPES, WORLD_STATUSES } from './models.js';

describe('domain vocabulary', () => {
  it('includes the event variants needed for the initial event log', () => {
    expect(EVENT_TYPES).toContain('FOUNDING');
    expect(EVENT_TYPES).toContain('TERRITORY_TRANSFER');
    expect(EVENT_TYPES).toContain('CONQUEST');
    expect(EVENT_TYPES).toContain('CUSTOM');
  });

  it('defines the supported world lifecycle states', () => {
    expect(WORLD_STATUSES).toEqual([
      'DRAFT',
      'ACTIVE',
      'COMPLETED',
      'ARCHIVED',
    ]);
  });
});
