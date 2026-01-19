export type LogLevel = "INFO" | "WARN" | "ERROR" | "DEBUG";

function ts() {
  // HH:MM:SS.mmm local
  const d = new Date();
  const pad = (n: number, w = 2) => String(n).padStart(w, "0");
  return `${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}.${pad(d.getMilliseconds(), 3)}`;
}

function fmt(obj?: any) {
  if (!obj) return "";
  if (typeof obj === "string") return obj;
  try {
    return JSON.stringify(obj);
  } catch {
    return String(obj);
  }
}

export const log = {
  info(msg: string, obj?: any) {
    console.log(`${ts()} INFO: ${msg}${obj ? " " + fmt(obj) : ""}`);
  },
  warn(msg: string, obj?: any) {
    console.log(`${ts()} WARN: ${msg}${obj ? " " + fmt(obj) : ""}`);
  },
  error(msg: string, obj?: any) {
    console.log(`${ts()} ERROR: ${msg}${obj ? " " + fmt(obj) : ""}`);
  },
  debug(msg: string, obj?: any) {
    if (process.env.LOG_DEBUG === "1") {
      console.log(`${ts()} DEBUG: ${msg}${obj ? " " + fmt(obj) : ""}`);
    }
  },
};
