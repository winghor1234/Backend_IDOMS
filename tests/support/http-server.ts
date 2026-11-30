import type { Server } from 'node:http';
import type { Express } from 'express';

export type { Server };

/**
 * Starts `app` listening on 127.0.0.1 on an OS-assigned port and returns the server.
 *
 * supertest's own `request(app)` lets Node pick the bind address too: `app.listen(0)` binds the
 * wildcard `[::]`, while supertest always dials `127.0.0.1`. On macOS a wildcard bind does not
 * conflict with another local process already listening on `127.0.0.1:<same port>` — the request
 * can silently land on that other process instead of this app. Passing an already-listening
 * server bound explicitly to `127.0.0.1` sidesteps this: supertest (see its `serverAddress`) skips
 * its own `.listen()` whenever the server it's given is already listening, and just reads the
 * port back off it.
 *
 * Pass the returned `Server` to supertest's `request()` in place of the bare `app`, and close it
 * in `afterAll` with `closeServer`.
 *
 * Resolves on the `'listening'` event rather than returning the server synchronously: unlike
 * `app.listen(0)` (no host, which binds synchronously), passing an explicit host string routes
 * through Node's async DNS-lookup path even for an IP literal, so `server.address()` is still
 * null immediately after the call returns.
 */
export function listenOnLoopback(app: Express): Promise<Server> {
  return new Promise((resolve, reject) => {
    const server = app.listen(0, '127.0.0.1');
    server.once('listening', () => resolve(server));
    server.once('error', reject);
  });
}

/** Closes a server started with `listenOnLoopback`. Await this in `afterAll`. */
export function closeServer(server: Server): Promise<void> {
  return new Promise((resolve, reject) => {
    server.close((err) => (err ? reject(err) : resolve()));
  });
}
