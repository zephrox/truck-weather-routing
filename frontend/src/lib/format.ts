const WEEKDAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];

/**
 * Times arrive as local wall-clock time with an offset, such as 2027-01-04T14:02-06:00.
 * They are read as written, so a browser in another time zone cannot shift them.
 */
export function wallClock(iso: string): Date {
  const [year, month, day] = iso.slice(0, 10).split("-").map(Number);
  const [hour, minute] = iso.slice(11, 16).split(":").map(Number);
  return new Date(Date.UTC(year, month - 1, day, hour, minute));
}

export const addHours = (clock: Date, hours: number) =>
  new Date(clock.getTime() + hours * 3_600_000);

export const weekday = (clock: Date) => WEEKDAYS[clock.getUTCDay()];

export function timeOfDay(clock: Date): string {
  const hour = clock.getUTCHours();
  const minutes = String(clock.getUTCMinutes()).padStart(2, "0");
  return `${hour % 12 || 12}:${minutes} ${hour < 12 ? "AM" : "PM"}`;
}

export const dayAndTime = (clock: Date) => `${weekday(clock)} ${timeOfDay(clock)}`;

export function duration(seconds: number): string {
  const minutes = Math.round(seconds / 60);
  const hours = Math.floor(minutes / 60);
  if (!hours) return `${minutes} min`;
  return minutes % 60 ? `${hours} h ${minutes % 60} min` : `${hours} h`;
}

export const whole = (value: number) => Math.round(value).toLocaleString("en-US");
export const miles = (value: number) => `${whole(value)} mi`;
export const cityOnly = (label: string) => label.split(",")[0];

/** Miles for a table: a sliver of road must never read as zero. */
export const milesCell = (value: number) => (value > 0 && value < 0.5 ? "<1" : whole(value));
