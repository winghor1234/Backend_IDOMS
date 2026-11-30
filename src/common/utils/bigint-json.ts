/**
 * Teach `JSON.stringify` how to render a BigInt.
 *
 * BigInt has no JSON representation — `JSON.stringify(1n)` throws outright:
 *
 *   TypeError: Do not know how to serialize a BigInt
 *
 * Every entity id is a `BigInt @id @default(autoincrement())`, so without this EVERY
 * response, log line, cache write and file export that carries an id throws at runtime.
 * None of that is visible to the type-checker: `tsc` is perfectly happy with a bigint
 * reaching `JSON.stringify`, so the failure only shows up when the route is actually hit.
 * That combination — silent to the compiler, fatal at runtime, on literally every endpoint
 * — is why this is installed once, globally, rather than per call site.
 *
 * Ids render as DECIMAL STRINGS (`"1042"`), which keeps the wire contract byte-identical to
 * the cuid strings clients already parse, so the front-ends need no change. Emitting them as
 * JSON numbers would instead risk precision loss above 2^53 in any consumer that parses into
 * a double, which is the failure mode BigInt exists to avoid in the first place.
 *
 * Implemented as a prototype method rather than a `JSON.stringify` replacer because ids are
 * serialized from many independent places (`res.json`, pino, exports, cache writes).
 * A replacer has to be threaded through each one and regresses silently the moment a new
 * call site forgets it; `toJSON` is honoured by every one of them automatically.
 */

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
