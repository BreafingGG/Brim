/** Open-Meteo. Only coordinates (or the typed city name) leave the machine. */
import { useEffect, useState } from "react";
import type { Settings } from "./lib";

export interface Weather {
  at: number;
  key: string;
  temp: number;
  code: number;
  isDay: boolean;
  utcOffset: number;
  days: { date: string; code: number; hi: number; lo: number; sunrise: string; sunset: string }[];
}

export async function searchCity(name: string) {
  const r = await fetch(`https://geocoding-api.open-meteo.com/v1/search?count=6&language=en&name=${encodeURIComponent(name)}`);
  if (!r.ok) throw new Error("Search failed");
  const j = await r.json();
  return ((j.results ?? []) as any[]).map((c) => ({
    name: c.name as string, lat: c.latitude as number, lon: c.longitude as number,
    detail: [c.admin1, c.country].filter(Boolean).join(", "), timezone: c.timezone as string,
  }));
}

async function load(city: NonNullable<Settings["city"]>, f: boolean, key: string): Promise<Weather> {
  const r = await fetch(
    `https://api.open-meteo.com/v1/forecast?latitude=${city.lat}&longitude=${city.lon}` +
      `&current=temperature_2m,weather_code,is_day&daily=weather_code,temperature_2m_max,temperature_2m_min,sunrise,sunset` +
      `&timezone=auto&forecast_days=7&temperature_unit=${f ? "fahrenheit" : "celsius"}`,
  );
  if (!r.ok) throw new Error("Weather unavailable");
  const j = await r.json();
  return {
    at: Date.now(), key, temp: j.current.temperature_2m, code: j.current.weather_code, isDay: !!j.current.is_day, utcOffset: j.utc_offset_seconds,
    days: j.daily.time.map((date: string, i: number) => ({
      date, code: j.daily.weather_code[i], hi: j.daily.temperature_2m_max[i], lo: j.daily.temperature_2m_min[i],
      sunrise: j.daily.sunrise[i], sunset: j.daily.sunset[i],
    })),
  };
}

const read = (key: string): Weather | null => {
  const w = JSON.parse(localStorage.getItem("brim:weather") ?? "null") as Weather | null;
  return w && w.key === key && Date.now() - w.at < 24 * 3600_000 ? w : null;
};

/** Cached for 30 minutes across windows; data older than a day is dropped. */
export function useWeather(s: Settings): Weather | null {
  const key = s.city ? `${s.city.lat},${s.city.lon},${s.fahrenheit},2` : "";
  const [w, set] = useState<Weather | null>(null);
  useEffect(() => {
    if (!s.city) return set(null);
    let stop = false;
    const tick = async () => {
      let cur = read(key);
      if (!cur || Date.now() - cur.at > 30 * 60_000) {
        try {
          cur = await load(s.city!, s.fahrenheit, key);
          localStorage.setItem("brim:weather", JSON.stringify(cur));
        } catch {
          /* offline: keep the last reading */
        }
      }
      if (!stop) set(cur);
    };
    void tick();
    const t = setInterval(tick, 5 * 60_000);
    return () => {
      stop = true;
      clearInterval(t);
    };
  }, [key]);
  return w;
}

export function describe(code: number, isDay = true): [string, string] {
  if (code === 0) return ["Clear", isDay ? "sun" : "moon"];
  if (code <= 2) return ["Partly cloudy", isDay ? "cloudsun" : "moon"];
  if (code === 3) return ["Cloudy", "cloud"];
  if (code <= 48) return ["Fog", "fog"];
  if (code <= 67 || (code >= 80 && code <= 82)) return ["Rain", "rain"];
  if (code <= 77 || code === 85 || code === 86) return ["Snow", "snow"];
  return ["Storm", "storm"];
}

/** Minutes since midnight on the city's own clock. */
export const cityMinutes = (utcOffset: number, now: number) => {
  const d = new Date(now + utcOffset * 1000);
  return d.getUTCHours() * 60 + d.getUTCMinutes();
};
/** "2026-12-18T08:04" (city time) -> 484 */
export const clockMinutes = (iso: string) => Number(iso.slice(11, 13)) * 60 + Number(iso.slice(14, 16));
