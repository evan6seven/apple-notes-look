const MONTH_NAMES = [
  "January",
  "February",
  "March",
  "April",
  "May",
  "June",
  "July",
  "August",
  "September",
  "October",
  "November",
  "December",
];

const WEEKDAY_NAMES = [
  "Sunday",
  "Monday",
  "Tuesday",
  "Wednesday",
  "Thursday",
  "Friday",
  "Saturday",
];

function startOfDay(date: Date): number {
  return new Date(date.getFullYear(), date.getMonth(), date.getDate()).getTime();
}

export function getDateGroupLabel(timestamp: number, now = new Date()): string {
  const date = new Date(timestamp);
  const todayStart = startOfDay(now);
  const targetStart = startOfDay(date);
  const diffDays = Math.floor((todayStart - targetStart) / 86_400_000);

  if (diffDays <= 0) {
    return "Today";
  }
  if (diffDays === 1) {
    return "Yesterday";
  }
  if (diffDays <= 7) {
    return "Previous 7 Days";
  }
  if (diffDays <= 30) {
    return "Previous 30 Days";
  }
  if (date.getFullYear() === now.getFullYear()) {
    return MONTH_NAMES[date.getMonth()];
  }
  return String(date.getFullYear());
}

export function formatShortNoteDate(timestamp: number, now = new Date()): string {
  const date = new Date(timestamp);
  const todayStart = startOfDay(now);
  const targetStart = startOfDay(date);
  const diffDays = Math.floor((todayStart - targetStart) / 86_400_000);

  if (diffDays <= 0) {
    return date.toLocaleTimeString(undefined, {
      hour: "numeric",
      minute: "2-digit",
    });
  }
  if (diffDays === 1) {
    return "Yesterday";
  }
  if (diffDays < 7) {
    return WEEKDAY_NAMES[date.getDay()];
  }
  const month = date.getMonth() + 1;
  const day = date.getDate();
  const year = String(date.getFullYear()).slice(-2);
  return `${month}/${day}/${year}`;
}

export function formatEditorDateHeader(timestamp: number): string {
  const date = new Date(timestamp);
  const datePart = `${MONTH_NAMES[date.getMonth()]} ${date.getDate()}, ${date.getFullYear()}`;
  const timePart = date.toLocaleTimeString(undefined, {
    hour: "numeric",
    minute: "2-digit",
  });
  return `${datePart} at ${timePart}`;
}
