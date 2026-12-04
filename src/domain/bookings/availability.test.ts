import { describe, expect, it } from "vitest";
import {
  generateSlots,
  localToUtc,
  type AvailabilityException,
  type AvailabilityRule,
  type BusyInterval,
} from "./availability";

const date = (value: string) => new Date(value);

const rule = (
  dayOfWeek: number,
  startsAtMinutes: number,
  endsAtMinutes: number,
  overrides: Partial<AvailabilityRule> = {},
): AvailabilityRule => ({
  dayOfWeek,
  startsAtMinutes,
  endsAtMinutes,
  isActive: true,
  ...overrides,
});

const timing = { durationMinutes: 60, bufferMinutes: 0 };

/**
 * Data dinâmica: a próxima terça-feira a partir de amanhã.
 *
 * Os testes não podem depender de uma data fixa: `generateSlots` filtra slots
 * no passado em relação ao `now` (padrão: `new Date()`), então datas fixas no
 * passado faziam os testes falhar com o tempo (time-bomb). A próxima terça
 * garante que o expediente de teste (09:00-12:00 BRT) esteja sempre no futuro.
 */
function nextTuesday(): string {
  const now = new Date();
  const day = (now.getUTCDay() + 1) % 7; // 0 = domingo ... 6 = sábado
  const daysUntilTuesday = ((2 - day + 7) % 7) + 1; // +1: pelo menos amanhã
  const tuesday = new Date(now);
  tuesday.setUTCDate(tuesday.getUTCDate() + daysUntilTuesday);
  return tuesday.toISOString().slice(0, 10);
}

const TUESDAY = nextTuesday();
const TUESDAY_09_TO_12 = [rule(2, 9 * 60, 12 * 60)];

/** Horário local (BRT) da terça de teste em ISO UTC. */
const at = (minutes: number) =>
  localToUtc(TUESDAY, minutes, "America/Sao_Paulo").toISOString();

describe("localToUtc", () => {
  it("converte horário local do prestador para UTC", () => {
    // America/Sao_Paulo está UTC-3 sem horário de verão desde 2019.
    expect(localToUtc(TUESDAY, 9 * 60, "America/Sao_Paulo").toISOString()).toBe(
      at(9 * 60),
    );
  });
});

describe("generateSlots", () => {
  it("gera slots dentro do expediente", () => {
    const slots = generateSlots({
      date: TUESDAY,
      timeZone: "America/Sao_Paulo",
      rules: TUESDAY_09_TO_12,
      exceptions: [],
      busyIntervals: [],
      timing,
    });

    expect(slots.map((slot) => slot.startsAt.toISOString())).toEqual([
      at(9 * 60),
      at(10 * 60),
      at(11 * 60),
    ]);
    expect(slots[0].occupiedUntil.toISOString()).toBe(at(10 * 60));
  });

  it("considera o intervalo do serviço no fim do período ocupado", () => {
    const slots = generateSlots({
      date: TUESDAY,
      timeZone: "America/Sao_Paulo",
      rules: TUESDAY_09_TO_12,
      exceptions: [],
      busyIntervals: [],
      timing: { durationMinutes: 60, bufferMinutes: 15 },
      stepMinutes: 60,
    });

    // 11:00 + 60 + 15 = 12:15, não cabe na janela que termina ao meio-dia.
    expect(slots.map((slot) => slot.startsAt.toISOString())).toEqual([
      at(9 * 60),
      at(10 * 60),
    ]);
    expect(slots[1].occupiedUntil.toISOString()).toBe(at(11 * 60 + 15));
  });

  it("remove slots sobrepostos a reservas existentes", () => {
    const busy: BusyInterval[] = [
      {
        startsAt: date(at(10 * 60)),
        occupiedUntil: date(at(11 * 60)),
      },
    ];

    const slots = generateSlots({
      date: TUESDAY,
      timeZone: "America/Sao_Paulo",
      rules: TUESDAY_09_TO_12,
      exceptions: [],
      busyIntervals: busy,
      timing,
    });

    expect(slots.map((slot) => slot.startsAt.toISOString())).toEqual([
      at(9 * 60),
      at(11 * 60),
    ]);
  });

  it("aceita slot adjacente a uma reserva", () => {
    const busy: BusyInterval[] = [
      {
        startsAt: date(at(9 * 60)),
        occupiedUntil: date(at(10 * 60)),
      },
    ];

    const slots = generateSlots({
      date: TUESDAY,
      timeZone: "America/Sao_Paulo",
      rules: TUESDAY_09_TO_12,
      exceptions: [],
      busyIntervals: busy,
      timing,
    });

    // O slot das 09:00 conflita com a reserva; o das 10:00 começa exatamente
    // quando ela termina e deve ser aceito.
    expect(slots.map((slot) => slot.startsAt.toISOString())).toEqual([
      at(10 * 60),
      at(11 * 60),
    ]);
  });

  it("bloqueio no dia não gera slots", () => {
    const exceptions: AvailabilityException[] = [
      { date: TUESDAY, kind: "blocked" },
    ];

    const slots = generateSlots({
      date: TUESDAY,
      timeZone: "America/Sao_Paulo",
      rules: TUESDAY_09_TO_12,
      exceptions,
      busyIntervals: [],
      timing,
    });

    expect(slots).toEqual([]);
  });

  it("horário especial substitui as regras do dia", () => {
    const exceptions: AvailabilityException[] = [
      {
        date: TUESDAY,
        kind: "custom_hours",
        startsAtMinutes: 14 * 60,
        endsAtMinutes: 15 * 60,
      },
    ];

    const slots = generateSlots({
      date: TUESDAY,
      timeZone: "America/Sao_Paulo",
      rules: TUESDAY_09_TO_12,
      exceptions,
      busyIntervals: [],
      timing,
    });

    expect(slots.map((slot) => slot.startsAt.toISOString())).toEqual([
      at(14 * 60),
    ]);
  });

  it("respeita a vigência das regras", () => {
    const rules = [
      rule(2, 9 * 60, 12 * 60, { validFrom: "2099-01-01" }),
      rule(2, 13 * 60, 14 * 60, { validUntil: "2000-01-01" }),
    ];

    const slots = generateSlots({
      date: TUESDAY,
      timeZone: "America/Sao_Paulo",
      rules,
      exceptions: [],
      busyIntervals: [],
      timing,
    });

    expect(slots).toEqual([]);
  });

  it("desconsidera regras inativas", () => {
    const slots = generateSlots({
      date: TUESDAY,
      timeZone: "America/Sao_Paulo",
      rules: [rule(2, 9 * 60, 12 * 60, { isActive: false })],
      exceptions: [],
      busyIntervals: [],
      timing,
    });

    expect(slots).toEqual([]);
  });

  it("combina múltiplos períodos e evita duplicar horários sobrepostos", () => {
    const rules = [rule(2, 9 * 60, 11 * 60), rule(2, 10 * 60, 12 * 60)];

    const slots = generateSlots({
      date: TUESDAY,
      timeZone: "America/Sao_Paulo",
      rules,
      exceptions: [],
      busyIntervals: [],
      timing,
    });

    expect(slots.map((slot) => slot.startsAt.toISOString())).toEqual([
      at(9 * 60),
      at(10 * 60),
      at(11 * 60),
    ]);
  });

  it("não gera slot no passado nem antes da antecedência mínima", () => {
    const slots = generateSlots({
      date: TUESDAY,
      timeZone: "America/Sao_Paulo",
      rules: TUESDAY_09_TO_12,
      exceptions: [],
      busyIntervals: [],
      timing,
      now: date(at(9 * 60 + 30)),
      minLeadMinutes: 60,
    });

    expect(slots.map((slot) => slot.startsAt.toISOString())).toEqual([
      at(11 * 60),
    ]);
  });

  it("sem janela suficiente para a duração não gera slots", () => {
    const slots = generateSlots({
      date: TUESDAY,
      timeZone: "America/Sao_Paulo",
      rules: [rule(2, 9 * 60, 9 * 60 + 30)],
      exceptions: [],
      busyIntervals: [],
      timing,
    });

    expect(slots).toEqual([]);
  });

  it("rejeita dados inválidos", () => {
    expect(() =>
      generateSlots({
        date: "31/12/2026",
        timeZone: "America/Sao_Paulo",
        rules: [],
        exceptions: [],
        busyIntervals: [],
        timing,
      }),
    ).toThrow(RangeError);

    expect(() =>
      generateSlots({
        date: TUESDAY,
        timeZone: "America/Sao_Paulo",
        rules: [],
        exceptions: [],
        busyIntervals: [],
        timing: { durationMinutes: 0, bufferMinutes: 0 },
      }),
    ).toThrow(RangeError);
  });
});
