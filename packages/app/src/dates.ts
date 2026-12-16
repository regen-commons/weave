export function fullDate(iso: string, dateStyle: "medium" | "long" = "long"): string {
  return new Intl.DateTimeFormat("en-GB", { dateStyle, timeZone: "UTC" }).format(
    new Date(`${iso}T00:00:00Z`),
  );
}
