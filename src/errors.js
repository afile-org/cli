// Mistakes and refusals every part of the CLI can raise.

/** A mistake in how a command was typed. */
export class UsageError extends Error {}

/** This agent has no link to a person's aFile server yet, or the link has ended. */
export class NotLinked extends Error {
  constructor(message = "This agent is not linked to a person's aFile server yet.") {
    super(message);
  }
}
