// An error whose message is safe to show to the person using the app.
export class ShownError extends Error {
  constructor(message, httpStatus) {
    super(message);
    this.name = new.target.name;
    this.userMessage = message;
    this.httpStatus = httpStatus;
  }
}

export class SignedOutError extends ShownError {
  constructor() { super('Sign in to continue.', 401); }
}
