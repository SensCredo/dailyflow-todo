export function formatDateStr(date: Date): string {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, "0");
  const d = String(date.getDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

export function getTodayStr(): string {
  return formatDateStr(new Date());
}

export function parseDateStr(dateStr: string): Date {
  const [y, m, d] = dateStr.split("-").map(Number);
  return new Date(y, (m || 1) - 1, d || 1);
}

export function addDays(dateStr: string, offset: number): string {
  const d = parseDateStr(dateStr);
  d.setDate(d.getDate() + offset);
  return formatDateStr(d);
}

const WEEKDAY_NAMES = ["周日", "周一", "周二", "周三", "周四", "周五", "周六"];

export function formatDateDisplay(dateStr: string): {
  full: string;
  weekday: string;
  isToday: boolean;
  relative: string;
} {
  const d = parseDateStr(dateStr);
  const today = getTodayStr();
  const diffMs =
    parseDateStr(dateStr).getTime() - parseDateStr(today).getTime();
  const diffDays = Math.round(diffMs / (1000 * 60 * 60 * 24));
  let relative = "";
  if (diffDays === 0) relative = "今天";
  else if (diffDays === -1) relative = "昨天";
  else if (diffDays === 1) relative = "明天";

  return {
    full: `${d.getFullYear()}年${d.getMonth() + 1}月${d.getDate()}日`,
    weekday: WEEKDAY_NAMES[d.getDay()],
    isToday: diffDays === 0,
    relative,
  };
}

export function getIsoWeekKey(date: Date = new Date()): string {
  const target = new Date(
    Date.UTC(date.getFullYear(), date.getMonth(), date.getDate())
  );
  const dayNum = target.getUTCDay() || 7;
  target.setUTCDate(target.getUTCDate() + 4 - dayNum);
  const yearStart = new Date(Date.UTC(target.getUTCFullYear(), 0, 1));
  const weekNo = Math.ceil(
    ((target.getTime() - yearStart.getTime()) / 86400000 + 1) / 7
  );
  return `${target.getUTCFullYear()}-W${String(weekNo).padStart(2, "0")}`;
}

export function weekKeyToMonday(weekKey: string): Date {
  const [yearStr, weekStr] = weekKey.split("-W");
  const year = Number(yearStr);
  const week = Number(weekStr);
  const jan4 = new Date(year, 0, 4);
  const jan4Day = jan4.getDay() || 7;
  const week1Mon = new Date(jan4);
  week1Mon.setDate(jan4.getDate() - (jan4Day - 1));
  const monday = new Date(week1Mon);
  monday.setDate(week1Mon.getDate() + (week - 1) * 7);
  return monday;
}

export function shiftIsoWeek(weekKey: string, deltaWeeks: number): string {
  const mon = weekKeyToMonday(weekKey);
  mon.setDate(mon.getDate() + deltaWeeks * 7);
  return getIsoWeekKey(mon);
}

export function getWeekDateRange(weekKey: string): {
  start: string;
  end: string;
  dates: string[];
} {
  const mon = weekKeyToMonday(weekKey);
  const dates: string[] = [];
  for (let i = 0; i < 7; i++) {
    const d = new Date(mon);
    d.setDate(mon.getDate() + i);
    dates.push(formatDateStr(d));
  }
  return {
    start: dates[0],
    end: dates[6],
    dates,
  };
}

export function getMonthCalendarDays(year: number, monthIndex: number): string[] {
  // Returns 42 dates (6 weeks, Mon -> Sun)
  const firstOfMonth = new Date(year, monthIndex, 1);
  const firstDayMon = (firstOfMonth.getDay() + 6) % 7; // 0=Mon..6=Sun
  const start = new Date(year, monthIndex, 1 - firstDayMon);
  const days: string[] = [];
  for (let i = 0; i < 42; i++) {
    const d = new Date(start);
    d.setDate(start.getDate() + i);
    days.push(formatDateStr(d));
  }
  return days;
}

export function diffCalendarDays(fromDateStr: string, toDateStr: string): number {
  const from = parseDateStr(fromDateStr);
  const to = parseDateStr(toDateStr);
  return Math.round((to.getTime() - from.getTime()) / (1000 * 60 * 60 * 24));
}

export interface DeadlineMeta {
  label: string;
  shortDate: string;
  daysLeft: number | null;
  tone: "overdue" | "urgent" | "normal" | "done" | "none";
}

export function formatDeadlineMeta(
  targetDate?: string | null,
  status?: "not_started" | "in_progress" | "paused" | "completed"
): DeadlineMeta {
  if (!targetDate) {
    return { label: "", shortDate: "", daysLeft: null, tone: "none" };
  }
  const shortDate = targetDate.slice(5);
  const today = getTodayStr();
  const daysLeft = diffCalendarDays(today, targetDate);

  if (status === "completed") {
    return {
      label: `目标 ${shortDate}`,
      shortDate,
      daysLeft,
      tone: "done",
    };
  }

  if (status === "paused") {
    return {
      label: `目标 ${shortDate}`,
      shortDate,
      daysLeft,
      tone: "done",
    };
  }

  if (daysLeft < 0) {
    return {
      label: `已逾期 ${Math.abs(daysLeft)} 天`,
      shortDate,
      daysLeft,
      tone: "overdue",
    };
  }
  if (daysLeft === 0) {
    return {
      label: "今天截止",
      shortDate,
      daysLeft,
      tone: "urgent",
    };
  }
  if (daysLeft === 1) {
    return {
      label: "明天截止",
      shortDate,
      daysLeft,
      tone: "urgent",
    };
  }
  if (daysLeft <= 3) {
    return {
      label: `剩余 ${daysLeft} 天`,
      shortDate,
      daysLeft,
      tone: "urgent",
    };
  }
  return {
    label: `剩余 ${daysLeft} 天`,
    shortDate,
    daysLeft,
    tone: "normal",
  };
}
