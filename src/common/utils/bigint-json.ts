

declare global {
  interface BigInt {
    /** Serialize as a decimal string so `JSON.stringify` doesn't throw. */
    toJSON(): string;
  }
}

BigInt.prototype.toJSON = function toJSON(this: bigint): string {
  return this.toString();
};

export {};
