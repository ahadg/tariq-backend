// Dates as each user sees them on their own phone.

export const isTimeZone = (tz: string) => {
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: tz });
    return true;
  } catch {
    return false;
  }
};

const parts = (tz: string, at: Date) =>
  Object.fromEntries(
    new Intl.DateTimeFormat('en-CA', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' })
      .formatToParts(at)
      .map((p) => [p.type, p.value]),
  );

/** "YYYY-MM-DD" in the user's time zone. */
export const localDay = (tz: string, at = new Date()) => {
  const p = parts(tz, at);
  return `${p.year}-${p.month}-${p.day}`;
};

/** "HH:MM" in the user's time zone. */
export const localTime = (tz: string, at = new Date()) => {
  const p = parts(tz, at);
  return `${p.hour}:${p.minute}`;
};

/** Adds whole days to a "YYYY-MM-DD" string. */
export const addDays = (day: string, n: number) => {
  const d = new Date(`${day}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
};
