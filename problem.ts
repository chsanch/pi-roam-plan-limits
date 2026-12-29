import type { Problem } from "./contract.ts";

/** A reading failure whose kind is already known; the reader shows this, never the error's text. */
export class ReadProblem extends Error {
	readonly problem: Problem;

	constructor(problem: Problem) {
		super(problem);
		this.name = "ReadProblem";
		this.problem = problem;
	}
}
