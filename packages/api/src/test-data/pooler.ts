import { connect, createServer, type AddressInfo, type Socket } from "node:net";

/**
 * A loopback stand-in for Supabase's shared pooler, for tests only. It copies what Supavisor 2.10.6 does where
 * Weave depends on it:
 * - session mode gives a client a database connection of its own until the client leaves;
 * - transaction mode answers a login by itself and lends a connection for one transaction at a time;
 * - a connection it opens carries the user and the database only, so a client's other startup parameters, such as
 *   `statement_timeout`, are dropped in both modes;
 * - a connection Postgres refuses (SQLSTATE 53300) ends the client that needed it with that same error;
 * - a lent connection is kept for the next client afterwards.
 * It needs a database that trusts loopback logins, and it speaks no TLS.
 */
export type Pooler = {
  port: number;
  /** How many times Postgres refused it a connection. */
  readonly refused: number;
  close(): Promise<void>;
};
type Client = {
  socket: Socket;
  backend: Backend | null;
  /** Messages not yet passed on, because the client has no connection. */
  held: Buffer[];
  waiting: boolean;
  /** Answers still due: one for each Query or Sync sent. */
  due: number;
  /** A message was sent after the last Query or Sync, so the exchange is not over. */
  partial: boolean;
};
type Backend = { socket: Socket; client: Client | null };

const QUERY = 81, SYNC = 83, TERMINATE = 88, ERROR = 69, READY = 90, IDLE = 73;
const LOGGED_IN = Buffer.from([82, 0, 0, 0, 8, 0, 0, 0, 0]);
const READY_IDLE = Buffer.from([READY, 0, 0, 0, 5, IDLE]);

/** Calls back with each whole protocol message in a stream. */
function messages(each: (type: number, message: Buffer) => void) {
  let rest: Buffer = Buffer.alloc(0);
  return (chunk: Buffer) => {
    rest = Buffer.concat([rest, chunk]);
    while (rest.length >= 5 && rest.length > rest.readUInt32BE(1)) {
      const end = 1 + rest.readUInt32BE(1);
      const message = rest.subarray(0, end);
      rest = rest.subarray(end);
      each(message[0]!, message);
    }
  };
}

/** A startup packet with only the user and the database a client named. */
function startupFor(packet: Buffer) {
  const words = packet.subarray(8).toString("utf8").split("\0");
  const named = (key: string) => words[words.findIndex((word, n) => n % 2 === 0 && word === key) + 1] ?? "";
  const body = Buffer.from(["user", named("user"), "database", named("database"), "", ""].join("\0"));
  const head = Buffer.alloc(8);
  head.writeUInt32BE(8 + body.length, 0);
  head.writeUInt32BE(196608, 4);
  return Buffer.concat([head, body]);
}

/** One pool, so every client must use the same login and database. `size` is the pool's own ceiling. */
export async function startPooler(database: { host: string; port: number }, mode: "session" | "transaction", size = 15): Promise<Pooler> {
  const clients = new Set<Client>();
  const backends = new Set<Backend>();
  const idle: Backend[] = [];
  const queue: Client[] = [];
  let startup: Buffer | undefined;
  let refused = 0;

  function lend(backend: Backend, client: Client) {
    client.waiting = false;
    client.backend = backend;
    backend.client = client;
    for (const message of client.held.splice(0)) backend.socket.write(message);
  }
  function release(backend: Backend) {
    if (backend.client) backend.client.backend = null;
    backend.client = null;
    const next = queue.shift();
    if (next) lend(backend, next);
    else idle.push(backend);
  }
  function checkout(client: Client) {
    if (client.backend || client.waiting) return;
    client.waiting = true;
    const free = idle.pop();
    if (free) return lend(free, client);
    if (backends.size >= size) return void queue.push(client);
    open(client);
  }
  function open(client: Client) {
    const backend: Backend = { socket: connect({ ...database, noDelay: true }), client };
    backends.add(backend);
    let ready = false;
    backend.socket.on("connect", () => backend.socket.write(startup!));
    backend.socket.on("data", messages((type, message) => {
      if (ready) {
        const user = backend.client;
        user?.socket.write(message);
        if (type !== READY || !user) return;
        user.due--;
        if (mode === "transaction" && message[5] === IDLE && user.due === 0 && !user.partial) release(backend);
      } else if (type === ERROR) {
        refused++;
        client.socket.end(message);
      } else if (type === READY) {
        ready = true;
        if (mode === "session") client.socket.write(Buffer.concat([LOGGED_IN, READY_IDLE]));
        if (clients.has(client)) lend(backend, client);
        else release(backend);
      }
    }));
    backend.socket.on("error", () => undefined);
    backend.socket.on("close", () => {
      backends.delete(backend);
      const at = idle.indexOf(backend);
      if (at >= 0) idle.splice(at, 1);
      if (ready) backend.client?.socket.destroy();
      const next = queue.shift();
      if (next) open(next);
    });
  }

  const server = createServer({ noDelay: true }, (socket) => {
    const client: Client = { socket, backend: null, held: [], waiting: false, due: 0, partial: false };
    clients.add(client);
    const read = messages((type, message) => {
      if (type === TERMINATE) return void socket.end();
      if (type === QUERY || type === SYNC) { client.due++; client.partial = false; } else client.partial = true;
      if (client.backend) client.backend.socket.write(message);
      else { client.held.push(message); checkout(client); }
    });
    let packet: Buffer | undefined = Buffer.alloc(0);
    socket.on("data", (chunk: Buffer) => {
      if (!packet) return read(chunk);
      packet = Buffer.concat([packet, chunk]);
      if (packet.length < 4 || packet.length < packet.readUInt32BE(0)) return;
      startup ??= startupFor(packet);
      packet = undefined;
      if (mode === "session") checkout(client);
      else socket.write(Buffer.concat([LOGGED_IN, READY_IDLE]));
    });
    socket.on("error", () => undefined);
    socket.on("close", () => {
      clients.delete(client);
      const at = queue.indexOf(client);
      if (at >= 0) queue.splice(at, 1);
      // A client that leaves in the middle of its work takes its connection with it.
      client.backend?.socket.destroy();
    });
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  return {
    port: (server.address() as AddressInfo).port,
    get refused() { return refused; },
    async close() {
      for (const { socket } of [...clients, ...backends]) socket.destroy();
      await new Promise((resolve) => server.close(resolve));
    },
  };
}
