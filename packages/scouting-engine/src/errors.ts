/** Thrown when a role or engine configuration is invalid. Configuration errors are programmer errors, not data abstentions. */
export class ScoutingConfigError extends Error {
  readonly code = 'config_invalid' as const;

  constructor(message: string) {
    super(message);
    this.name = 'ScoutingConfigError';
  }
}

/** Thrown when the query or the player input is malformed (not a data-quality abstention). */
export class ScoutingInputError extends Error {
  readonly code: 'query_invalid' | 'input_invalid';

  constructor(code: 'query_invalid' | 'input_invalid', message: string) {
    super(message);
    this.name = 'ScoutingInputError';
    this.code = code;
  }
}
