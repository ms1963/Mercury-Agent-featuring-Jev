/** Errors of the wiki. */
export class WikiError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'WikiError';
  }
}

/** The model's reply could not be used: it was cut off, or it was not the JSON that was asked for. */
export class WikiFormatError extends WikiError {
  constructor(message: string) {
    super(message);
    this.name = 'WikiFormatError';
  }
}
