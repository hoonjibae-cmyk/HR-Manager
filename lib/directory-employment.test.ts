import { describe, expect, it } from 'vitest';
import { activeDirectoryEmployees } from './directory-employment';

describe('directory employment dates', () => {
  it('includes planned resignations without changing the explicit active requirement', () => {
    expect(activeDirectoryEmployees(new Date('2026-12-08T07:00:00Z'))).toEqual({
      active: true,
      OR: [{ resignDate: null }, { resignDate: { gte: new Date('2026-12-08T00:00:00Z') } }],
    });
  });
  it('keeps the resignation day inclusive until the next Korean calendar day', () => {
    expect(activeDirectoryEmployees(new Date('2026-12-22T14:59:59Z')).OR[1].resignDate?.gte)
      .toEqual(new Date('2026-12-22T00:00:00Z'));
    expect(activeDirectoryEmployees(new Date('2026-12-22T15:00:00Z')).OR[1].resignDate?.gte)
      .toEqual(new Date('2026-12-23T00:00:00Z'));
  });
  it('uses the Korean year boundary even while the server is on the previous UTC day', () => {
    expect(activeDirectoryEmployees(new Date('2026-12-31T15:00:00Z')).OR[1].resignDate?.gte)
      .toEqual(new Date('2027-01-01T00:00:00Z'));
  });
});
