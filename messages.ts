// The plugin's texts people read.
import type { LimitWindow, Problem } from "./contract.ts";
import { limitsPlugin } from "./plugin.ts";

export const messages = limitsPlugin.messages({
	en: {
		title: "Plan limits",
		figure: (name: string, span: string, percent: number) => `Plan limits: ${name}, ${span}, ${percent}% used`,
		figureEmpty: "Plan limits",
		span: (span: LimitWindow["span"]) =>
			({ "5h": "5 hours", week: "Week", month: "Month", "api-month": "API month" })[span],
		spanShort: (span: LimitWindow["span"]) =>
			({ "5h": "5 h", week: "Week", month: "Month", "api-month": "API month" })[span],
		percent: (percent: number) => `${percent}%`,
		resets: (time: string) => `resets in ${time}`,
		resetDone: "has reset",
		minutes: (minutes: number) => `${minutes} min`,
		hours: (hours: number, minutes: number) => `${hours} h ${minutes} min`,
		days: (days: number, hours: number) => `${days} d ${hours} h`,
		wholeDays: (days: number) => `${days} d`,
		amount: (used: string, of: string) => `${used} of ${of}`,
		problem: (problem: Problem) =>
			({
				unsupported: "No limit data",
				refused: "Access refused: sign in again",
				unreachable: "Couldn't read it now",
			})[problem],
		readAgo: (time: string) => `Read ${time} ago`,
		reading: "Reading…",
		refresh: "Refresh",
	},
	es: {
		title: "Límites de los planes",
		figure: (name: string, span: string, percent: number) =>
			`Límites de los planes: ${name}, ${span}, ${percent} % usado`,
		figureEmpty: "Límites de los planes",
		span: (span: LimitWindow["span"]) =>
			({ "5h": "5 horas", week: "Semana", month: "Mes", "api-month": "Mes (API)" })[span],
		spanShort: (span: LimitWindow["span"]) =>
			({ "5h": "5 h", week: "Semana", month: "Mes", "api-month": "Mes (API)" })[span],
		percent: (percent: number) => `${percent} %`,
		resets: (time: string) => `se reinicia en ${time}`,
		resetDone: "ya se reinició",
		minutes: (minutes: number) => `${minutes} min`,
		hours: (hours: number, minutes: number) => `${hours} h ${minutes} min`,
		days: (days: number, hours: number) => `${days} d ${hours} h`,
		wholeDays: (days: number) => `${days} d`,
		amount: (used: string, of: string) => `${used} de ${of}`,
		problem: (problem: Problem) =>
			({
				unsupported: "Sin datos de límite",
				refused: "Acceso rechazado: inicia sesión de nuevo",
				unreachable: "No se pudo leer ahora",
			})[problem],
		readAgo: (time: string) => `Leído hace ${time}`,
		reading: "Leyendo…",
		refresh: "Actualizar",
	},
});
