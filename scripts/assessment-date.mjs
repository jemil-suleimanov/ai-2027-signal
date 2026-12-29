export function assessmentDateError(value, file, today) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return 'invalid date (expected YYYY-MM-DD)';

  const date = new Date(`${value}T00:00:00Z`);
  if (Number.isNaN(date.valueOf()) || date.toISOString().slice(0, 10) !== value) {
    return 'invalid date (expected YYYY-MM-DD)';
  }
  if (value > today) return 'date must not be in the future';
  if (file !== `${value}.md`) return 'filename must match date';
  return null;
}
