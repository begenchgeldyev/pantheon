export type Query = {
  report: "summary" | "profiles" | "timeline" | "turns" | "daily";
  from: string;
  to: string;
  page?: number;
  profile?: string;
  ip?: string;
  path?: string;
};
type Pair = { label: string; count: number };
type Entry = {
  profile: string;
  conversation?: string;
  questions?: number;
  views?: number;
  first?: string;
  last?: string;
  at?: number;
  path?: string;
  kind?: string;
  answer?: string;
  question?: string;
  outcome?: string;
  country?: string;
  city?: string;
  ip?: string;
  device?: string;
  source?: string;
  control?: string;
  destination?: string;
  ms?: number;
  day?: string;
  partial?: boolean;
  totals?: { questions?: number; visitors?: number };
};
type Stats = {
  visitors?: number;
  questions?: number;
  periods?: number;
  returning?: number;
  newVisitors?: number;
  online?: number;
  meanMs?: number | null;
  measured?: number;
  sources?: Pair[];
  countries?: Pair[];
  downloads?: Pair[];
  links?: Pair[];
  actions?: Pair[];
  pages?: { path: string; visitors: number; meanMs?: number; github: number }[];
};
export type Result = {
  utc?: {
    segment: number;
    start: number;
    end: number;
    day: string;
    bucketViews: number | null;
    bucketPdf: number | null;
    partial: boolean;
    included: boolean;
  }[];
  unattributedPdf?: number | null;
  coverage?: { since?: number; partial?: boolean; enabled?: boolean; expired?: boolean; truncated?: boolean };
  expired?: boolean;
  visitors?: number | null;
  observed?: Stats | null;
  views?: number | null;
  pdf?: number | null;
  ranking?: { path: string; name: string; views: number }[];
  rows?: Entry[];
  more?: boolean;
};
export type Read = (q: Query) => Promise<Result>;
const day = 86400000;
const date = (v: number) => new Date(v).toISOString().slice(0, 10);
const shift = (value: string, n: number) => date(Date.parse(value) + n * day);
const num = (v: unknown) => v ?? "нет данных";
const sec = (v?: number | null) => (v == null ? "нет замеров" : Math.round(v / 1000) + " с");
const intent =
  /сколько.*(?:сайт|пользовател|человек|вопросов|онлайн)|(?:какие|какой|каком|куда|кто).*(?:проект|заходил|ссылк)|активно.*врем|среднее время|пос[ие]тител|посещаем|просмотр|переход|переходил|клик|статистик.*сайт|аналитик|портфолио|трафик|источник.*сайт|откуда.*приш|скача.*резюме|популяр.*проект|времени.*сайт|спрашива.*терминал|задава.*терминал|вопрос.*терминал|переписк.*терминал|просматриваем|(?:профил[ья]|profile) [a-f0-9]{32}|^\/portfolio\b/i;
const follow =
  /^(?:(?:а |и |за )?(?:сегодня|вчера|позавчера|недел|месяц|за |в прошл|подробнее|следующ|ещё|еще|сравни|сколько из них|откуда они|дальше|у него|по дням|ссылк|проект|по источникам|что (?:он|они)|вопросы))/i;
const detail = /профил|переписк|диалог|спрашива|вопросы|что делал|путь посетител|истори.*посетител/;
const section = /следующ|ещё|еще|дальше/;
export type Context = {
  subject?: string;
  part?: number;
  project?: string;
  expires: number;
  from: string;
  to: string;
  topic: string;
  page: number;
  profile?: string;
};
export function accepts(text: string, prior?: Context) {
  return intent.test(text) || Boolean(prior && prior.expires > Date.now() && follow.test(text));
}
function range(text: string, prior?: Context) {
  const today = date(Date.now() + 7 * 3600000);
  const dates = text.match(/\d{4}-\d\d-\d\d/g);
  if (dates) return { from: dates[0], to: dates[1] ?? dates[0] };
  if (text.includes("позавчера")) return { from: shift(today, -2), to: shift(today, -2) };
  if (text.includes("вчера")) return { from: shift(today, -1), to: shift(today, -1) };
  const n = Number(text.match(/(\d{1,3})\s*(?:дн|ден)/)?.[1]);
  if (n > 0 && n <= 366) return { from: shift(today, 1 - n), to: today };
  if (/недел/.test(text)) {
    const monday = shift(today, -((new Date(today).getUTCDay() + 6) % 7));
    if (/прошл/.test(text)) return { from: shift(monday, -7), to: shift(monday, -1) };
    return { from: /эт/.test(text) ? monday : shift(today, -6), to: today };
  }
  if (/прошл.*месяц/.test(text)) {
    const end = shift(today.slice(0, 8) + "01", -1);
    return { from: end.slice(0, 8) + "01", to: end };
  }
  if (/месяц/.test(text)) return { from: today.slice(0, 8) + "01", to: today };
  if (!/сегодня/.test(text) && /последн\S*\s+посетител/.test(text)) return { from: shift(today, -30), to: today };
  if (!/сегодня/.test(text) && prior) return { from: prior.from, to: prior.to };
  return { from: today, to: today };
}
function ranking(title: string, pairs?: Pair[]) {
  return (
    title +
    " — " +
    (pairs
      ?.slice(0, 10)
      .map((p) => p.label + " (" + p.count + ")")
      .join(", ") || "нет данных")
  );
}
function overview(text: string, r: Result, next?: Context) {
  const a = r.observed;
  const rows = [`Просмотры — ${num(r.views)}. Посетители — ${num(r.visitors)}.`];
  if (r.coverage?.partial || r.coverage?.truncated) rows.push("Неполное покрытие периода.");
  if (r.coverage?.enabled === false) rows.push("Весь период или его часть подробный сбор был выключен.");
  if (a && r.visitors == null && a.visitors != null)
    rows.push(
      `В доступных записях с ${new Date(r.coverage?.since ?? 0).toLocaleString("ru-RU", { timeZone: "Asia/Tomsk" })} замечено профилей — ${a.visitors}. За полный период оценка недоступна.`,
    );
  for (const s of r.utc ?? [])
    rows.push(
      `Отдельный участок UTC ${s.day} #${s.segment} ${new Date(s.start).toISOString()} — ${new Date(s.end).toISOString()} · ${num(s.bucketViews)} просмотров, PDF ${num(s.bucketPdf)}${s.partial ? " · неполные данные" : ""}${s.included ? "" : " · часть за запрошенный период выделить нельзя"}`,
    );
  if (r.coverage?.expired) rows.push("Часть детализации уже удалена.");
  if (!a) rows.push("Подробные данные недоступны.");
  else {
    if (r.visitors != null)
      rows.push(`Новые — ${num(a.newVisitors)}, вернулись — ${num(a.returning)}. Посещений — ${num(a.periods)}.`);
    rows.push(`Среднее активное время — ${sec(a.meanMs)} (${a.measured ?? 0} замеров). Вопросы — ${num(a.questions)}.`);
    if (/онлайн/.test(text)) rows.push(`За последние пять минут периода — ${num(a.online)}.`);
    if (/источник|откуда|приш|трафик/.test(text))
      rows.push(
        ranking("Источники", /скача|pdf|резюме/.test(text) ? a.downloads : a.sources),
        ranking("Страны", a.countries),
      );
    if (/клик|ссыл|пере[хш]|github/.test(text)) rows.push(ranking("Ссылки", a.links), ranking("Действия", a.actions));
  }
  if (/проект|github|просмотр|портфолио/.test(text)) {
    const projects = (r.ranking ?? [])
      .filter((p) => p.path.startsWith("/projects/"))
      .map((p) => ({ ...p, stats: a?.pages?.find((i) => i.path === p.path) }));
    if (/дольш|врем/.test(text)) projects.sort((a, b) => (b.stats?.meanMs ?? 0) - (a.stats?.meanMs ?? 0));
    if (/github/.test(text)) projects.sort((a, b) => (b.stats?.github ?? 0) - (a.stats?.github ?? 0));
    if (next)
      next.project =
        projects.find((p) => text.includes(p.path) || text.includes(p.name.toLowerCase()))?.path ?? projects[0]?.path;
    for (const p of projects.slice(0, 10))
      rows.push(
        `${p.name} · ${p.views} просм. · ${num(p.stats?.visitors)} посет. · GitHub ${num(p.stats?.github)} · ${sec(p.stats?.meanMs)}`,
      );
  }
  rows.push(
    "Запросы PDF — " +
      num(r.pdf) +
      (r.unattributedPdf == null ? "" : ", без источника посещения — " + r.unattributedPdf),
  );
  return rows.join("\n");
}

export async function answer(question: string, read: Read, prior?: Context) {
  const request = question.toLowerCase();
  const continuation = !!(prior && section.test(request) && prior.part);
  const subject = /проект|github|просмотр/.test(request)
    ? "проект"
    : /клик|ссыл/.test(request)
      ? "ссылки"
      : /источник|откуда/.test(request)
        ? "источники"
        : /онлайн/.test(request)
          ? "онлайн"
          : follow.test(request)
            ? prior?.subject
            : undefined;
  const text = request;
  const { from, to } = range(text, prior);
  const ref = text.match(/\b[a-f0-9]{32}\b/)?.[0];
  const topic =
    /спрашива|переписк|диалог|вопросы/.test(text) && !/сколько/.test(text)
      ? "turns"
      : /список|кто заходил/.test(text)
        ? "profiles"
        : ref || detail.test(text)
          ? "timeline"
          : /по дням/.test(text)
            ? "daily"
            : prior && follow.test(text) && !intent.test(text)
              ? prior.topic
              : "summary";
  const page = continuation ? prior.page : section.test(text) && topic === prior?.topic ? (prior?.page ?? 1) + 1 : 1;
  const next: Context = { from, to, topic, subject, page, expires: Date.now() + 900000 };
  const lines = [`${from} — ${to} · Томск`];
  if (/^(?:пожалуйста,? )?перешли |отправь|передай|опубликуй|выполни|запусти|делегируй/.test(text))
    return { next, text: "Приватные отчёты доступны только для чтения в этом чате." };
  if (topic === "turns") {
    let profile =
      ref ?? (prior?.topic === "turns" || /у него|этого посетител|что он /.test(text) ? prior?.profile : undefined);
    if (!ref && /последн\S*\s+посетител/.test(text)) {
      const list = await read({ report: "profiles", from, to, page: 1 });
      profile = list.rows?.[0]?.profile;
      if (!profile) return { next, text: lines.join("\n") + "\nНет доступных профилей за этот период." };
    }
    next.profile = profile;
    const r = await read({ report: "turns", from, to, profile, page });
    for (const row of r.rows ?? []) {
      const time = new Date(row.at ?? 0).toLocaleString("ru-RU", { timeZone: "Asia/Tomsk" });
      lines.push(
        `${time} · профиль ${row.profile} · диалог ${row.conversation} · ${row.outcome}\n> ${row.question}\n${row.answer ?? ""}`,
      );
    }
    if (!r.rows?.length)
      lines.push(r.expired ? "Подробная история хранится 30 дней." : "За этот период нет записанных вопросов.");
    if (r.more) lines.push("Продолжение — «Дальше».");
  } else if (topic === "timeline" || topic === "profiles") {
    let profile = ref ?? (prior?.topic === "timeline" && !/последн/.test(text) ? prior.profile : undefined);
    if (!profile) {
      const list = await read({ report: "profiles", from, to, page: topic === "profiles" ? page : 1 });
      if (topic === "profiles") {
        for (const row of list.rows ?? [])
          lines.push(`${row.profile} · просмотры ${row.views} · вопросы ${row.questions}`);
        if (list.more) lines.push("Продолжение — «Дальше».");
      } else profile = list.rows?.[0]?.profile;
      if (!list.rows?.length)
        lines.push(list.expired ? "Детали недоступны за пределами 30 дней." : "Нет записей за этот период.");
    }
    if (profile) {
      next.profile = profile;
      const r = await read({ report: "timeline", from, to, profile, page });
      lines.push("Профиль " + profile);
      for (const e of r.rows ?? []) {
        const time = new Date((e.at ?? 0) - (e.kind === "time" ? (e.ms ?? 0) : 0)).toLocaleString("ru-RU", {
          timeZone: "Asia/Tomsk",
        });
        if (e.kind === "turn") lines.push(`${time} · ${e.outcome}\n> ${e.question}\n${e.answer ?? ""}`);
        else
          lines.push(
            [
              time,
              e.path,
              e.control ?? e.kind,
              e.destination,
              e.ms && sec(e.ms),
              e.ip,
              e.city,
              e.country,
              e.device,
              e.source,
              ...(/все поля|подробн/.test(text) ? [JSON.stringify(e)] : []),
            ]
              .filter(Boolean)
              .join(" · "),
          );
      }
      if (!r.rows?.length) lines.push("Нет доступных записей.");
      if (r.more) lines.push("Продолжение — «Дальше».");
    }
  } else if (topic === "daily") {
    const r = await read({ report: "daily", from, to, page });
    for (const d of r.rows ?? [])
      lines.push(
        `${d.day} · посетители ${num(d.totals?.visitors)} · вопросы ${num(d.totals?.questions)}${d.partial ? " · неполные данные" : ""}`,
      );
    if (!r.rows?.length) lines.push("Нет закрытых дней.");
  } else {
    const main = await read({ report: "summary", from, to });
    const projects = main.ranking?.filter((p) => /^\/projects\/\d+$/.test(p.path)) ?? [];
    if (/github|гитхаб/.test(text) && /из них|по нему|этого проекта/.test(text)) {
      next.project = prior?.project;
      const project = projects.find((p) => p.path === next.project);
      const stats = main.observed?.pages?.find((p) => p.path === next.project);
      if (!next.project) lines.push("Сначала укажи проект.");
      else if (!stats?.visitors || main.coverage?.expired || main.coverage?.truncated)
        lines.push("Недостаточно данных для расчёта.");
      else
        lines.push(
          `${project?.name ?? next.project} · На GitHub перешли ${stats.github} из ${stats.visitors} посетителей (${Math.round((stats.github * 1000) / stats.visitors) / 10}%).${main.coverage?.partial || main.coverage?.enabled === false ? " Данные за период неполные." : ""}`,
        );
      return { next, text: lines.join("\n") };
    }
    const focus = text + " " + (subject ?? "");
    lines.push(overview(focus, main, next));
    if (/сравн|относительно/.test(text)) {
      const duration = 1 + (Date.parse(to) - Date.parse(from)) / day;
      const prev = { from: shift(from, -duration), to: shift(from, -1) };
      const previous = await read({ report: "summary", ...prev });
      if (main.visitors == null || previous.visitors == null)
        lines.push("Нет сопоставимых полных данных за оба периода.");
      else lines.push(`Предыдущий период ${prev.from} — ${prev.to}`, overview(focus, previous));
    }
  }
  const result = lines.join("\n");
  const offset = continuation ? (prior.part ?? 0) : 0;
  let end = Math.min(offset + 3600, result.length);
  if (end < result.length && /[\uD800-\uDBFF]/.test(result[end - 1])) end--;
  if (end < result.length) next.part = end;
  return {
    next,
    text: (result.slice(offset, end) || "Запись больше недоступна.") + (next.part ? "\nПродолжение — «Дальше»." : ""),
  };
}
