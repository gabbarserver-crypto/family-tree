/* Calendar: Hindu panchang + tyohaar + holidays. Panchang maths is passed in from app.js. */
const MONTHS = ["Chaitra","Vaishakh","Jyeshtha","Ashadh","Shravan","Bhadrapad","Ashwin","Kartik","Margashirsha","Paush","Magh","Phalgun"];
/* [amanta month, tithi 1..30, time the tithi must prevail, name] */
const FESTIVALS = [
  [0,1,"rise","Gudi Padwa / Chaitra Navratri"],[0,9,"noon","Ram Navami"],[0,15,"rise","Hanuman Jayanti"],[1,3,"rise","Akshaya Tritiya"],[1,15,"rise","Buddha Purnima"],
  [3,2,"rise","Rath Yatra"],[3,15,"rise","Guru Purnima"],[4,15,"aft","Raksha Bandhan"],[4,23,"night","Janmashtami"],[5,4,"noon","Ganesh Chaturthi"],
  [6,1,"rise","Sharad Navratri"],[6,10,"aft","Dussehra"],[6,19,"moon","Karwa Chauth"],[6,28,"set","Dhanteras"],[6,30,"set","Diwali"],
  [7,1,"rise","Govardhan Puja"],[7,2,"aft","Bhai Dooj"],[7,6,"set","Chhath Puja"],[7,15,"rise","Guru Nanak Jayanti"],
  [10,5,"noon","Vasant Panchami"],[10,29,"night","Maha Shivratri"],[11,15,"set","Holika Dahan"]
];
const JAYANTI = { "01-12":"Swami Vivekananda Jayanti", "01-13":"Lohri", "01-23":"Netaji Jayanti", "01-30":"Shaheed Diwas" };
const NATIONAL = { "01-26":"Republic Day", "04-14":"Ambedkar Jayanti", "05-01":"Labour Day", "08-15":"Independence Day", "10-02":"Gandhi Jayanti", "12-25":"Christmas" };
/* Saal-dar-saal badalne wali chhuttiyan (Eid, Good Friday, state holidays): sarkari list se yahan jodein. */
const EXTRA = { "2027-03-26":"Good Friday" };

/* Google ka public "Holidays in India" calendar. Sirf "Public holiday" wale din chhutti mane jate hain. */
const GCAL = "https://www.googleapis.com/calendar/v3/calendars/" + encodeURIComponent("en.indian#holiday@group.v.calendar.google.com") + "/events";
export async function fetchGoogleHolidays(year, key, doFetch = fetch) {
  const q = new URLSearchParams({ key, singleEvents: "true", maxResults: "500", timeMin: `${year}-01-01T00:00:00Z`, timeMax: `${year + 1}-01-01T00:00:00Z` });
  const r = await doFetch(`${GCAL}?${q}`);
  if (!r.ok) throw new Error(`HTTP ${r.status}`);
  const out = {};
  for (const e of (await r.json()).items || []) {
    const day = e.start?.date;
    if (day && /^public holiday/i.test(e.description || "")) (out[day] ||= []).push(e.summary);
  }
  return out;
}

export function createCalendar(P) {   // P: { panchangAt, sunTimes, moon, sun }
  const cache = new Map(), google = {};   // google: "YYYY-MM-DD" -> [names]
  const jdAt = (y, m, d, min) => Date.UTC(y, m - 1, d) / 86400000 + 2440587.5 + (min - 330) / 1440;   // minutes IST -> JD
  const elong = jd => (((P.moon(jd) - P.sun(jd)) % 360) + 360) % 360;
  function newMoon(jd, dir) {   // dir -1: previous, +1: next
    let t = jd + (dir < 0 ? -elong(jd) : 360 - elong(jd)) / 12.19;
    for (let i = 0; i < 4; i++) t -= (((elong(t) + 180) % 360) - 180) / 12.19;
    return t;
  }
  function lunarMonth(jd) {
    const a = Math.floor(P.sun(newMoon(jd, -1)) / 30), b = Math.floor(P.sun(newMoon(jd, 1)) / 30);
    return { i: (a + 1) % 12, adhik: a === b };
  }
  function timeOf(kind, st) {
    return { rise: st.rise, noon: (st.rise + st.set) / 2, aft: st.rise + (st.set - st.rise) * 0.7, set: st.set + 30, moon: st.set + 150, night: 1440 }[kind];
  }
  function festivalsOn(y, m, d, lat, lng) {
    const prev = new Date(Date.UTC(y, m - 1, d - 1)), st = P.sunTimes(y, m, d, lat, lng);
    const pst = P.sunTimes(prev.getUTCFullYear(), prev.getUTCMonth() + 1, prev.getUTCDate(), lat, lng);
    const out = [];
    for (const [month, tithi, kind, name] of FESTIVALS) {
      const jd = jdAt(y, m, d, timeOf(kind, st));
      const now = P.panchangAt(jd).tn, before = P.panchangAt(jd - 1 + (timeOf(kind, pst) - timeOf(kind, st)) / 1440).tn;
      let hit = now === tithi && before !== tithi;
      if (!hit && now === (tithi + 28) % 30 + 1) {   // kshaya tithi: aaj se pehle wali, kal agli -> beech wali aaj hi
        const next = P.panchangAt(jd + 1).tn;
        hit = next === tithi % 30 + 1;
      }
      if (!hit) continue;
      const lm = lunarMonth(now === tithi ? jd : jd + 0.5);
      if (lm.i === month && !lm.adhik) out.push(name);
    }
    const sign = (yy, mm, dd, s) => Math.floor(P.sun(jdAt(yy, mm, dd, s.set)) / 30);
    if (sign(y, m, d, st) === 9 && sign(y, m, d - 1, pst) === 8) out.push("Makar Sankranti");
    return out;
  }
  function day(y, m, d, lat, lng) {
    const key = `${y}-${m}-${d}-${lat}`;
    const iso = `${y}-${String(m).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
    const withHolidays = info => ({ ...info, holidays: google[iso] || [NATIONAL[iso.slice(5)], EXTRA[iso]].filter(Boolean) });
    if (cache.has(key)) return withHolidays(cache.get(key));
    const st = P.sunTimes(y, m, d, lat, lng), jd = jdAt(y, m, d, st.rise), pj = P.panchangAt(jd), lm = lunarMonth(jd);
    const shown = pj.paksha === "Krishna" ? (lm.i + 1) % 12 : lm.i;   // North Indian (purnimanta) month name
    const fest = festivalsOn(y, m, d, lat, lng);
    if (JAYANTI[iso.slice(5)]) fest.push(JAYANTI[iso.slice(5)]);
    const y1 = new Date(Date.UTC(y, m - 1, d - 1));
    if (festivalsOn(y1.getUTCFullYear(), y1.getUTCMonth() + 1, y1.getUTCDate(), lat, lng).includes("Holika Dahan")) fest.push("Holi");
    const info = { ...pj, month: (lm.adhik ? "Adhik " : "") + MONTHS[shown], st, fest };
    cache.set(key, info);
    return withHolidays(info);
  }
  return { day, addHolidays: map => Object.assign(google, map) };
}
