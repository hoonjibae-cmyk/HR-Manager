/** Resignation dates are calendar dates. Keep access through that date in Korea,
 * while an explicitly inactive employee stays excluded even with a future date. */
export function activeDirectoryEmployees(now = new Date()) {
  const kst = new Date(now.getTime() + 9 * 60 * 60 * 1000);
  const today = new Date(Date.UTC(kst.getUTCFullYear(), kst.getUTCMonth(), kst.getUTCDate()));
  return { active: true, OR: [{ resignDate: null }, { resignDate: { gte: today } }] };
}
