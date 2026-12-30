// Our own departure forecast. The idea is the one any gate agent uses: your flight
// can't leave before the plane that's flying in to operate it has landed, reached
// the gate and been turned around, and FAA programs at either airport add their own holds.
import type { FaaProgram, FlightSnapshot, Prediction, Risk } from "./types.ts";

const MIN = 60_000;

/** Typical minimum turn time: widebodies take longer to unload, clean and board. */
export function minTurnMinutes(aircraftType: string | null): number {
  const t = (aircraftType ?? "").toUpperCase();
  if (/^(B74|B77|B78|A33|A34|A35|A38)/.test(t)) return 75;
  if (/^(CRJ|E1|E7|E17|E75|DH8)/.test(t)) return 30;
  return 40;
}

function ms(iso: string | null | undefined): number | null {
  if (!iso) return null;
  const t = Date.parse(iso);
  return Number.isNaN(t) ? null : t;
}

/** When the inbound plane should reach its gate: actual, else estimated, else scheduled. */
export function inboundGateArrival(inbound: FlightSnapshot): number | null {
  const d = inbound.destination;
  const gate = ms(d.gate.actual) ?? ms(d.gate.estimated);
  if (gate != null) return gate;
  const wheels = ms(d.runway.actual) ?? ms(d.runway.estimated);
  if (wheels != null) return wheels + 8 * MIN; // typical taxi in
  return ms(d.gate.scheduled);
}

export function predict(flight: FlightSnapshot, inbound: FlightSnapshot | null, programs: FaaProgram[], now = Date.now()): Prediction {
  const sched = ms(flight.origin.gate.scheduled);
  const reasons: string[] = [];

  if (flight.phase === "cancelled") return { risk: "cancelled", departure: null, delayMinutes: 0, turnBufferMinutes: null, reasons: ["The flight is cancelled."] };

  const actual = ms(flight.origin.gate.actual);
  if (actual != null || ["departed", "airborne", "landed", "arrived", "diverted"].includes(flight.phase)) {
    const dep = actual ?? ms(flight.origin.runway.actual) ?? sched;
    const delay = sched != null && dep != null ? Math.round((dep - sched) / MIN) : 0;
    return { risk: "done", departure: dep != null ? new Date(dep).toISOString() : null, delayMinutes: delay, turnBufferMinutes: null, reasons: [] };
  }

  const listed = ms(flight.origin.gate.estimated) ?? sched;
  let best = listed ?? now;
  if (listed != null && sched != null && listed - sched >= 5 * MIN) {
    reasons.push(`The departure time posted is ${Math.round((listed - sched) / MIN)} min late.`);
  }

  let buffer: number | null = null;
  if (inbound && inbound.phase !== "cancelled") {
    const inArr = inboundGateArrival(inbound);
    if (inArr != null) {
      const turn = minTurnMinutes(flight.aircraftType ?? inbound.aircraftType);
      const ready = inArr + turn * MIN;
      buffer = Math.round(((listed ?? best) - inArr) / MIN);
      if (ready > best + 4 * MIN) {
        reasons.push(
          `Your plane, ${inbound.ident} from ${inbound.origin.airport}, reaches the gate ${buffer < 0 ? `${-buffer} min after` : `only ${buffer} min before`} your departure, and it needs about ${turn} min to turn around.`,
        );
        best = ready;
      }
    }
  } else if (inbound?.phase === "cancelled") {
    reasons.push("The plane that was flying in to operate your flight is cancelled, so the airline has to swap in another one.");
  }

  for (const p of programs) {
    if (p.airport === flight.origin.airport && p.kind === "ground_stop" && p.until) {
      const until = ms(p.until);
      if (until != null && until > best) {
        reasons.push(`The FAA has a ground stop at ${p.airport} until ${new Date(until).toISOString().slice(11, 16)} UTC (${p.reason}).`);
        best = until;
      }
    }
    if (p.airport === flight.destination.airport && p.kind === "ground_delay" && p.minutes) {
      reasons.push(`The FAA is holding flights headed to ${p.airport} an average of ${p.minutes} min (${p.reason}).`);
      best += p.minutes * MIN;
    }
    if (p.airport === flight.origin.airport && p.kind === "departure_delay" && p.minutes) {
      reasons.push(`Departures from ${p.airport} are running ${p.minutes}+ min late (${p.reason}).`);
      best = Math.max(best, (listed ?? best) + p.minutes * MIN);
    }
  }

  if (listed != null && sched != null && listed - sched < 5 * MIN && best - listed >= 10 * MIN) {
    reasons.push(`${flight.airline} still lists it on time.`);
  }

  const delay = sched != null ? Math.round((best - sched) / MIN) : 0;
  let risk: Risk = "on_time";
  if (delay >= 30) risk = "likely_late";
  else if (delay >= 10 || (buffer != null && buffer < minTurnMinutes(flight.aircraftType) + 10)) risk = "watch";
  if (reasons.length === 0) reasons.push("Nothing points to a delay right now.");

  return { risk, departure: new Date(best).toISOString(), delayMinutes: delay, turnBufferMinutes: buffer, reasons };
}
