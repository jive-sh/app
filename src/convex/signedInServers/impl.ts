import { Effect, Layer, Option } from "effect";
import { ServerAccess, ServerAddress, SignedInServers, type IServerAccess, type ISignedInServers, type SignedInServer } from "./interface";
import { makeSignedInServer } from "./signedInServer";

const nameOf = ServerAddress.$match({
  Organization: ({ organization }) => `organization:${organization}`,
  Billing: () => "billing",
});

interface Known {
  readonly url: string;
  readonly server: SignedInServer;
}

class SignedInServersImpl implements ISignedInServers {
  private readonly known = new Map<string, Known>();

  constructor(private readonly access: IServerAccess) {}

  *get(address: ServerAddress) {
    const name = nameOf(address);
    const maybeKnown = Option.fromUndefinedOr(this.known.get(name));
    if (Option.isSome(maybeKnown)) {
      if (maybeKnown.value.url === address.url) return maybeKnown.value.server;
      yield* Effect.forkDetach(Effect.gen(() => maybeKnown.value.server.close()));
    }
    const server: SignedInServer = yield* makeSignedInServer({
      name, url: address.url, requestToken: () => this.access.requestToken(address), refused: () => this.access.refused(name),
    });
    this.known.set(name, { url: address.url, server });
    return server;
  }

  *closeAll() {
    const servers = [...this.known.values()];
    this.known.clear();
    yield* Effect.forEach(servers, ({ server }) => Effect.forkDetach(Effect.gen(() => server.close())), { discard: true });
  }
}

export const SignedInServersLive = Layer.effect(SignedInServers, Effect.gen(function* () {
  return new SignedInServersImpl(yield* ServerAccess);
}));
