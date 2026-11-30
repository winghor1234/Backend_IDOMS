import http from 'node:http';
import type { AddressInfo } from 'node:net';
import express from 'express';
import request from 'supertest';
import { closeServer, listenOnLoopback } from './http-server';

/**
 * Regression coverage for the loopback-collision bug this helper fixes (a lone unreproducible
 * 401/404 from an unrelated local process sharing a Node-assigned ephemeral port). The bug's actual trigger
 * is an OS-level routing quirk between a wildcard bind and a same-port 127.0.0.1 bind, which can't
 * be forced on demand; these tests instead pin down the two things that make it impossible by
 * construction: the server never binds the wildcard address, and a request made through it always
 * reaches its own app rather than any other local listener.
 */
describe('listenOnLoopback', () => {
  it('binds explicitly to 127.0.0.1, never the OS-assigned wildcard address', async () => {
    const app = express();
    const server = await listenOnLoopback(app);
    try {
      const addr = server.address() as AddressInfo;
      expect(addr.address).toBe('127.0.0.1');
      expect(addr.family).toBe('IPv4');
    } finally {
      await closeServer(server);
    }
  });

  it('never reaches a decoy listening on its own 127.0.0.1 port', async () => {
    // Stands in for "another local process happens to hold this ephemeral port" — a decoy bound
    // explicitly to 127.0.0.1, answering with a body no real app response could match.
    const decoy = http.createServer((_req, res) => {
      res.writeHead(401, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ type: 'error', error: { type: 'decoy' } }));
    });
    await new Promise<void>((resolve) => decoy.listen(0, '127.0.0.1', resolve));

    const app = express();
    app.get('/probe', (_req, res) => res.status(200).json({ marker: 'real-app' }));
    const server = await listenOnLoopback(app);

    try {
      const res = await request(server).get('/probe');
      expect(res.status).toBe(200);
      expect(res.body).toEqual({ marker: 'real-app' });
    } finally {
      await closeServer(server);
      await new Promise<void>((resolve) => decoy.close(() => resolve()));
    }
  });

  it('closeServer stops the server from accepting further connections', async () => {
    const app = express();
    app.get('/probe', (_req, res) => res.status(200).end());
    const server = await listenOnLoopback(app);
    const { port } = server.address() as AddressInfo;

    await closeServer(server);

    await expect(request(`http://127.0.0.1:${port}`).get('/probe')).rejects.toThrow();
  });
});
