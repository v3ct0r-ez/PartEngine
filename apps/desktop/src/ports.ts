import * as net from 'node:net';

/** Resolves true if nothing is listening on host:port (we can bind it). */
export function isPortFree(port: number, host = '127.0.0.1'): Promise<boolean> {
  return new Promise((resolve) => {
    const srv = net.createServer();
    srv.once('error', () => resolve(false));
    srv.once('listening', () => srv.close(() => resolve(true)));
    srv.listen(port, host);
  });
}

/** Throws a user-readable error when a required port is already taken. */
export async function assertPortFree(port: number, what: string, host = '127.0.0.1'): Promise<void> {
  if (!(await isPortFree(port, host))) {
    throw new Error(
      `La porta ${port} (${what}) è già in uso da un altro programma. ` +
        'Chiudi l’altra istanza o il programma che la usa, poi riavvia PartEngine.',
    );
  }
}
